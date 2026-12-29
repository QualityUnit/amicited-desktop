import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import {
  chatsNeedingYou,
  nextChatNeedingYou,
  searchDomains,
  shelveQuietDomains,
} from "./domainShelf";

const environmentId = EnvironmentId.make("local");

const domain = (
  displayName: string,
  options: { readonly pinned?: boolean; readonly createdAt?: string } = {},
) => ({
  group: {
    displayName,
    pinned: options.pinned ?? false,
    createdAt: options.createdAt ?? "2026-01-01T00:00:00.000Z",
    memberProjectRefs: [{ environmentId, projectId: ProjectId.make(displayName) }],
  },
});

const names = (domains: ReadonlyArray<ReturnType<typeof domain>>) =>
  domains.map(({ group }) => group.displayName);

describe("shelveQuietDomains", () => {
  const quiet = ["h", "g", "f", "e", "d", "c", "b", "a"].map((name) => domain(name));

  it("lists pinned domains, domains in use, then the last five to go quiet", () => {
    const { listed, more } = shelveQuietDomains({
      domains: [...quiet, domain("busy"), domain("kept", { pinned: true })],
      projectsInUse: new Set(["local:busy"]),
      threads: [
        // Settling the last chat puts its domain first among the quiet ones.
        {
          environmentId,
          projectId: ProjectId.make("h"),
          latestUserMessageAt: "2026-02-01T00:00:00.000Z",
          settledAt: "2026-03-02T00:00:00.000Z",
        },
        {
          environmentId,
          projectId: ProjectId.make("g"),
          latestUserMessageAt: "2026-03-01T00:00:00.000Z",
          settledAt: null,
        },
      ],
    });
    expect(names(listed)).toEqual(["kept", "busy", "h", "g", "a", "b", "c"]);
    expect(names(more)).toEqual(["d", "e", "f"]);
  });

  it("lists a domain added today, and every domain when only one would be left over", () => {
    const added = domain("z", { createdAt: "2026-04-01T00:00:00.000Z" });
    const empty = { projectsInUse: new Set<string>(), threads: [] };
    expect(names(shelveQuietDomains({ domains: [...quiet, added], ...empty }).listed)[0]).toBe("z");
    expect(shelveQuietDomains({ domains: quiet.slice(0, 6), ...empty }).more).toEqual([]);
    expect(shelveQuietDomains({ domains: quiet.slice(0, 7), ...empty }).more).toHaveLength(2);
  });
});

describe("chats needing you", () => {
  const chat = (id: string, overrides: Parameters<typeof makeThreadFixture>[0] = {}) =>
    makeThreadFixture({ environmentId, id: ThreadId.make(id), ...overrides });
  const now = "2026-03-05T00:00:00.000Z";

  it("counts cloud approvals and questions, longest wait first", () => {
    const waiting = chatsNeedingYou(
      [
        chat("question", { hasPendingUserInput: true, updatedAt: "2026-03-03T00:00:00.000Z" }),
        chat("idle"),
        chat("cloud", { updatedAt: "2026-03-02T00:00:00.000Z" }),
        chat("snoozed-cloud", {
          snoozedUntil: "2026-03-06T00:00:00.000Z",
          snoozedAt: "2026-03-04T00:00:00.000Z",
        }),
      ],
      new Set(["cloud", "snoozed-cloud"]),
      now,
    );
    expect(waiting.map((thread) => thread.id)).toEqual(["cloud", "question"]);
  });

  it("walks to the next waiting chat and skips the open one", () => {
    const waiting = [chat("a"), chat("b"), chat("c")];
    const next = (open: string | null) =>
      nextChatNeedingYou(waiting, open === null ? null : `local:${open}`)?.id;
    expect([next(null), next("a"), next("c"), next("other")]).toEqual(["a", "b", "a", "a"]);
    expect(nextChatNeedingYou([waiting[0]!], "local:a")).toBeUndefined();
  });
});

it("finds a domain by name or brand, names starting with the query first", () => {
  const domains = ["my-oak.test", "oak.test", "pine.test"].map((name) => domain(name).group);
  const search = (query: string) =>
    searchDomains(domains, query, (group) =>
      group.displayName === "pine.test" ? ["Evergreen Ltd"] : [],
    ).map((group) => group.displayName);
  expect(search("oak")).toEqual(["oak.test", "my-oak.test"]);
  expect(search("evergreen")).toEqual(["pine.test"]);
  expect(search("  ")).toEqual([]);
});
