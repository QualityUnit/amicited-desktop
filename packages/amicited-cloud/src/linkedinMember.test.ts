import * as NodeCrypto from "node:crypto";
import { expect, it } from "vite-plus/test";
import { LinkedInMemberApi } from "./linkedinMember.ts";

const time = Date.parse("2026-03-16T12:00:00Z");
const profile = {
  profileId: "profile",
  workspaceId: "workspace",
  identityId: undefined,
  otherIdentities: [],
};
const content = {
  kind: "link",
  text: "Studio (R&D) #1",
  url: "https://example.test/guide",
} as const;
function fixture(picture?: string, image?: () => Response) {
  const storage = new Map<string, string>();
  const posts: RequestInit[] = [];
  let challenge = "";
  let subject = "member-1";
  let response = () =>
    new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:121" } });
  const provider = new LinkedInMemberApi(
    "approved-app",
    (key) => ({
      read: async () => storage.get(key),
      write: async (value) => {
        storage.set(key, value);
      },
      clear: async () => {
        storage.delete(key);
      },
    }),
    async (url) => {
      const auth = new URL(url);
      expect(auth.origin).toBe("https://www.linkedin.com");
      expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
      challenge = auth.searchParams.get("code_challenge")!;
      const callback = new URL(auth.searchParams.get("redirect_uri")!);
      expect(callback.hostname).toBe("127.0.0.1");
      callback.searchParams.set("code", "one-time");
      callback.searchParams.set("state", "incorrect");
      expect((await fetch(callback)).status).toBe(400);
      callback.searchParams.set("state", auth.searchParams.get("state")!);
      expect((await fetch(callback)).status).toBe(200);
    },
    async (url, init) => {
      expect(init?.redirect).toBe("error");
      if (url === "https://www.linkedin.com/oauth/v2/accessToken") {
        const params = new URLSearchParams(String(init?.body));
        expect(params.has("client_secret")).toBe(false);
        expect(params.get("code")).toBe("one-time");
        expect(
          NodeCrypto.createHash("sha256").update(params.get("code_verifier")!).digest("base64url"),
        ).toBe(challenge);
        return Response.json({
          access_token: "private grant",
          expires_in: 7200,
          scope: "openid profile w_member_social",
        });
      }
      if (url === picture && image) {
        expect(new Headers(init?.headers).has("Authorization")).toBe(false);
        expect(init?.credentials).toBe("omit");
        return image();
      }
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer private grant");
      if (url === "https://api.linkedin.com/v2/userinfo")
        return Response.json({ sub: subject, name: "Taylor Jones", picture });
      expect(url).toBe("https://api.linkedin.com/rest/posts");
      posts.push(init!);
      return response();
    },
  );
  return {
    provider,
    storage,
    posts,
    signal: new AbortController().signal,
    changeMember: () => {
      subject = "different-member";
    },
    reply: (next: () => Response) => {
      response = next;
    },
  };
}

it("keeps the profile URL out of the keychain and fetches only bounded LinkedIn photos without credentials", async () => {
  const calls: string[] = [];
  for (const [url, size] of [
    ["https://media.licdn.com/dms/image/photo", 4],
    ["https://media.licdn.com/dms/image/large", 524289],
    ["https://media.licdn.com.example.test/dms/image/photo", 4],
    ["http://media.licdn.com/dms/image/photo", 4],
    ["https://media.licdn.com@localhost/dms/image/photo", 4],
  ] as const) {
    const { provider, signal, storage } = fixture(url, () => {
      calls.push(url);
      return new Response(new Uint8Array(size), { headers: { "content-type": "image/jpeg" } });
    });
    const linked = await provider.connect(profile, time, signal);
    expect(linked.photo).toBe(
      url.endsWith(".com/dms/image/photo") && url.startsWith("https:")
        ? "data:image/jpeg;base64,AAAAAA=="
        : undefined,
    );
    await linked.commit();
    expect(storage.get(profile.profileId)).not.toContain(url);
  }
  expect(calls).toEqual([
    "https://media.licdn.com/dms/image/photo",
    "https://media.licdn.com/dms/image/large",
  ]);
});

it("binds the verified subject consistently per workspace, checks the author and stores grants only in the vault", async () => {
  const { provider, storage, posts, signal, changeMember } = fixture();
  const linked = await provider.connect(profile, time, signal);
  expect(linked).toMatchObject({
    label: "Taylor Jones",
    identityId: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  const id = linked.identityId;
  expect(storage.size).toBe(0);
  await linked.commit();
  await expect(
    provider.connect({ ...profile, profileId: "another", otherIdentities: [id] }, time, signal),
  ).rejects.toMatchObject({ message: "DUPLICATE_IDENTITY" });
  expect(storage.size).toBe(1);
  const post = await provider.prepare("profile", id, content, time, signal);
  expect(await post(signal)).toBe("urn:li:share:121");
  expect(JSON.parse(String(posts[0]?.body))).toMatchObject({
    author: "urn:li:person:member-1",
    commentary: "Studio \\(R&D\\) \\#1\n\nhttps://example.test/guide",
    visibility: "PUBLIC",
  });
  await expect(
    provider.prepare("profile", id, content, time + 7200000, signal),
  ).rejects.toMatchObject({ message: "SESSION_EXPIRED" });
  await provider.forget("profile");
  expect(storage.size).toBe(0);
  const renewed = await provider.connect(profile, time, signal);
  expect(renewed.identityId).toBe(id);
  await renewed.commit();
  const elsewhere = await provider.connect(
    { ...profile, profileId: "other", workspaceId: "other" },
    time,
    signal,
  );
  expect(elsewhere.identityId).not.toBe(id);
  changeMember();
  await expect(provider.prepare("profile", id, content, time, signal)).rejects.toMatchObject({
    message: "IDENTITY_MISMATCH",
  });
  await provider.forget("profile");
  await expect(
    provider.connect({ ...profile, identityId: id }, time, signal),
  ).rejects.toMatchObject({ message: "IDENTITY_MISMATCH" });
  expect(storage.has("profile")).toBe(false);
  expect(posts).toHaveLength(1);
});

it("respects provider backoff and treats missing receipts or server failures as uncertain", async () => {
  const { provider, reply, signal } = fixture();
  const { identityId, commit } = await provider.connect(profile, time, signal);
  await commit();
  const submit = await provider.prepare("profile", identityId, content, time, signal);
  for (const [header, seconds] of [
    ["5", 3600],
    ["7200", 7200],
    ["Mon, 16 Mar 2026 15:00:00 GMT", 10800],
    ["", 86400],
  ] as const) {
    reply(() => new Response(null, { status: 429, headers: { "Retry-After": header } }));
    await expect(submit(signal)).rejects.toMatchObject({
      message: "RATE_LIMITED",
      retryAfter: seconds,
    });
  }
  for (const status of [201, 408, 500, 502]) {
    reply(() => new Response(null, { status }));
    await expect(submit(signal)).rejects.toMatchObject({ message: "OUTCOME_UNKNOWN" });
  }
});
