vi.mock("./components/settings/useSettingsProjectGroups", () => ({
  useSettingsProjectGroups: () => [],
}));
vi.mock("./amicited/SetupTrackingPrompts", () => ({
  SetupTrackingPrompts: ({ initialPrompts }: { initialPrompts: readonly string[] }) => (
    <ul aria-label="Initial prompts">
      {initialPrompts.map((prompt) => (
        <li key={prompt}>{prompt}</li>
      ))}
    </ul>
  ),
}));
vi.mock("./amicited/siteAuditState", async (original) => ({
  ...(await original<typeof import("./amicited/siteAuditState")>()),
  useIssues: () => ({ issues: [], audits: [] }),
}));
vi.mock("./amicited/amicitedTracking", () => ({
  useFirstCheckChat: () => async () => {
    state.firstCheckCalls.push("create");
    return null;
  },
}));
vi.mock("./amicited/amicitedConnections", () => ({
  ConnectAiAppsGrid: () => <section aria-label="AI apps">Connect your AI apps</section>,
  useConnections: () => ({ snapshot: { connections: [] } }),
}));
import { CloudFooter } from "./rpc/amicitedCloud";
import "./index.css";
import { page, userEvent } from "vite-plus/test/browser";
import * as Cause from "effect/Cause";
import { expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import type { Connection } from "@amicited/cloud-client/model";
import type { Cms } from "@amicited/cloud-client/domainModel";
import type { CloudWebsite } from "@amicited/cloud-client/rpc";
import { act, render } from "../test/render";
import { LIVE_REFRESH_MIN_INTERVAL_MS } from "./hooks/useLiveRefresh";
const state = vi.hoisted(() => ({
  projectRoots: [] as string[],
  threadSelections: [] as unknown[],
  connected: true,
  access: "free" as "free" | "full",
  firstCheckCalls: [] as string[],
  folderPath: "/fixture/site",
  inspectPath: null as
    | null
    | ((path: string) => Promise<{ _tag: "Success"; value: { git: boolean; framework: string } }>),
  clonePhase: "done" as "done" | "failed" | null,
  connections: new Map<string, Connection>(),
  failSave: false,
  emptyDomains: false,
  workspaces: [] as Array<{ id: string; name: string; plan: string; canCreateDomains?: boolean }>,
  workspaceId: "test",
  workspaceUpdates: new EventTarget(),
  loadWebsites: null as
    | null
    | ((
        workspaceId: string,
      ) => Promise<{ _tag: "Success"; value: readonly CloudWebsite[] } | { _tag: "Failure" }>),
  cloudPrompts: [] as string[],
  importedWebsite: null as CloudWebsite | null,
  requests: [] as Array<{
    label: string;
    workspaceId?: string;
    domainId?: string;
    copiedProjectId?: string;
    mode?: string;
    projectId?: string;
    website?: string;
    brand?: string;
    cms?: Cms;
    siteFiles?: string | null;
    workspaceRoot?: string;
    remoteUrl?: string;
    destinationPath?: string;
  }>,
}));
vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtomValue: () => true,
}));
vi.mock("./state/environments", async (original) => ({
  ...(await original<typeof import("./state/environments")>()),
  usePrimaryEnvironmentId: () => "local",
  usePrimaryEnvironment: () => null,
  useEnvironment: () => ({ connection: { phase: state.connected ? "connected" : "connecting" } }),
  useEnvironmentProviders: () => new Map(),
}));
vi.mock("./state/projectClones", async (original) => ({
  ...(await original<typeof import("./state/projectClones")>()),
  silenceProjectCloneToasts: () => {},
  useProjectClone: (ref: unknown) =>
    ref && state.clonePhase ? { phase: state.clonePhase, percent: 100 } : null,
}));
vi.mock("./state/entities", async (original) => ({
  ...(await original<typeof import("./state/entities")>()),
  useThreadShell: () => null,
  useProjects: () =>
    state.projectRoots.map((workspaceRoot) => ({ environmentId: "local", workspaceRoot })),
  useServerConfigs: () => new Map([["local", { newProjectsRoot: "/fixture/clones" }]]),
}));
vi.mock("./localApi", async (original) => ({
  ...(await original<typeof import("./localApi")>()),
  createLocalApi: () => ({
    shell: { openExternal: async () => {} },
    dialogs: { pickFolder: async () => state.folderPath },
  }),
}));
vi.mock("./amicited/amicitedAccount", async () => {
  const { useEffect, useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.workspaceUpdates.addEventListener("change", listener);
    return () => state.workspaceUpdates.removeEventListener("change", listener);
  };
  return {
    WorkspaceSwitcher: () => null,
    switchCommand: { label: "account:switch", permissionAtom: () => null },
    OlderWebsites: ({ onCount }: { onCount(count: number): void }) => {
      useEffect(() => onCount(0), [onCount]);
      return null;
    },
    useAmicitedAccount: () => {
      const workspaceId = useSyncExternalStore(subscribe, () => state.workspaceId);
      const workspaces = (
        state.workspaces.length ? state.workspaces : [{ id: "test", name: "Acme", plan: "Pro" }]
      ).map((workspace) => ({ ...workspace, access: state.access }));
      return {
        environmentId: "local",
        account: { workspaces, accountWide: true },
        current: workspaces.find(({ id }) => id === workspaceId),
      };
    },
  };
});
vi.mock("./marketing", () => ({
  MarketingSubscriptions: () => <section aria-label="Assistant setup">Assistant</section>,
}));
vi.mock("./hooks/useThreadRouteTarget", async (original) => ({
  ...(await original<typeof import("./hooks/useThreadRouteTarget")>()),
  useThreadRouteTarget: () => null,
}));
vi.mock("./hooks/useSettings", async (original) => ({
  ...(await original<typeof import("./hooks/useSettings")>()),
  usePrimarySettings: () => ({
    textGenerationModelSelection: { instanceId: "codex", model: "gpt-6-luna" },
  }),
}));
vi.mock("./hooks/useHandleNewThread", () => ({
  useNewThreadHandler: () => async (_project: unknown, options?: { modelSelection?: unknown }) => {
    state.threadSelections.push(options?.modelSelection);
  },
}));
vi.mock("./state/use-atom-command", () => ({
  useAtomCommand:
    (command: { label: string }) =>
    async ({
      input,
    }: {
      input?: {
        projectId?: string;
        workspaceId?: string;
        domainId?: string;
        copiedProjectId?: string;
        mode?: string;
        sourceProjectId?: string;
        apiKey?: string;
        website?: string;
        brand?: string;
        cms?: Cms;
        siteFiles?: string | null;
        workspaceRoot?: string;
        remoteUrl?: string;
        destinationPath?: string;
        path?: string;
      };
    }) => {
      state.requests.push({
        label: command.label,
        ...(input?.workspaceId ? { workspaceId: input.workspaceId } : {}),
        ...(input?.domainId ? { domainId: input.domainId } : {}),
        ...(input?.copiedProjectId ? { copiedProjectId: input.copiedProjectId } : {}),
        ...(input?.mode ? { mode: input.mode } : {}),
        ...(input?.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
        ...(input?.remoteUrl ? { remoteUrl: input.remoteUrl } : {}),
        ...(input?.destinationPath ? { destinationPath: input.destinationPath } : {}),
        ...(input?.projectId ? { projectId: input.projectId } : {}),
        ...(input?.website ? { website: input.website } : {}),
        ...(input?.brand !== undefined ? { brand: input.brand } : {}),
        ...(input?.cms !== undefined ? { cms: input.cms } : {}),
        ...(input?.siteFiles !== undefined ? { siteFiles: input.siteFiles } : {}),
      });
      if (command.label === "environment-data:source-control:project-clone-start")
        return { _tag: "Success", value: { cwd: input?.destinationPath } };
      if (command.label === "setup:read") return { _tag: "Success", value: { finished: false } };
      if (command.label === "website-audit:run") {
        const checkedAt = "2026-11-12T09:00:00Z";
        return {
          _tag: "Success",
          value: {
            audit: {
              projectId: input?.projectId,
              hostname: "flowhunt.io",
              checkedAt,
              result: {
                id: "fixture-audit",
                tool: "seo.site.audit",
                input: { url: "https://flowhunt.io" },
                status: "success",
                startedAt: checkedAt,
                durationMs: 0,
                output: {
                  status: "partial",
                  score: 72,
                  coverage: "1/6 checked",
                  groups: [
                    {
                      name: "Search and social preview",
                      result: {
                        score: 72,
                        findings: [
                          {
                            title: "Social previews",
                            status: "warn",
                            why: "Shared links need a preview.",
                            fix: "Add Open Graph metadata.",
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        };
      }
      if (command.label === "setup:cloud-websites")
        return state.loadWebsites?.(input?.workspaceId ?? "") ?? { _tag: "Success", value: [] };
      if (command.label === "setup:cloud-prompts")
        return { _tag: "Success", value: state.cloudPrompts };
      if (command.label === "account:switch" && input?.workspaceId) {
        state.workspaceId = input.workspaceId;
        state.workspaceUpdates.dispatchEvent(new Event("change"));
        return { _tag: "Success" };
      }
      if (
        command.label === "domains:list" &&
        state.importedWebsite?.workspaceId === state.workspaceId
      )
        return {
          _tag: "Success",
          value: [
            {
              ...state.importedWebsite,
              projectId: "created-domain",
              brand: "Imported",
              connectionRef: "created-domain",
            },
          ],
        };
      if (command.label === "domains:list" && !state.connected) return { _tag: "Failure" };
      if (command.label === "domains:inspect" && state.inspectPath)
        return state.inspectPath(input?.path ?? "");
      if (command.label === "domains:inspect")
        return { _tag: "Success", value: { git: true, framework: "Next.js" } };
      if (command.label === "environment-data:projects:create-new")
        return {
          _tag: "Success",
          value: { projectId: "created-domain", workspaceRoot: "/unused" },
        };
      if (command.label === "domains:save" || command.label === "domains:configure") {
        if (state.failSave) {
          state.failSave = false;
          return { _tag: "Failure", cause: Cause.fail(new Error("Could not save this domain.")) };
        }
        if (input?.workspaceId && input.domainId && input.website)
          state.importedWebsite = {
            workspaceId: input.workspaceId,
            hostname: input.website,
            domainId: input.domainId,
          };
        return {
          _tag: "Success",
          value: {
            projectId: input?.projectId ?? input?.copiedProjectId ?? "created-domain",
            hostname: input?.website,
            brand: "Acme",
            connectionRef: input?.projectId,
          },
        };
      }
      const value =
        command.label === "domains:list"
          ? (state.emptyDomains ? [] : ["a", "b"]).map((projectId) => ({
              projectId,
              hostname: `${projectId}.example`,
              brand: projectId,
              connectionRef: projectId,
            }))
          : (() => {
              const projectId = input?.projectId ?? "";
              if (command.label === "domains:reuse")
                state.connections.set(
                  projectId,
                  state.connections.get(input?.sourceProjectId ?? "")!,
                );
              if (input?.apiKey)
                state.connections.set(projectId, {
                  state: "connected",
                  workspace: "Fixture workspace",
                  scopes: [],
                });
              return state.connections.get(projectId) ?? { state: "disconnected" };
            })();
      return { _tag: "Success", value };
    },
}));
vi.mock("./state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => async () => ({ _tag: "Success" }),
}));
import { DomainMigration, DomainConnection, NewDomainDialog } from "./marketingDomains";
it("offers account reuse immediately after another domain connects", async () => {
  state.connections.clear();
  state.requests.length = 0;
  const destination = EnvironmentId.make("local");
  await using screen = await render(
    <>
      <DomainConnection
        destination={destination}
        domain={{ projectId: "a", hostname: "a.example", brand: "A", connectionRef: "a" }}
      />
      <DomainConnection
        destination={destination}
        domain={{ projectId: "b", hostname: "b.example", brand: "B", connectionRef: "b" }}
      />
    </>,
  );
  await screen.getByRole("button", { name: "Connect", exact: true }).first().click();
  await page.getByText("Use an API key instead", { exact: true }).click();
  await page.getByLabelText("Workspace API key").first().fill("fixture-a");
  await page.getByRole("button", { name: "Connect with key", exact: true }).first().click();
  await page.getByRole("button", { name: "Start 7-day free trial", exact: true }).click();
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() =>
    expect(state.requests).toContainEqual({ label: "cloud:reset-access", projectId: "a" }),
  );
  await userEvent.keyboard("{Escape}");
  const reuse = screen.getByRole("button", {
    name: "Use the account connected to a.example",
    exact: true,
  });
  await expect.element(reuse).toBeVisible();
  await reuse.click();
  await vi.waitFor(() =>
    expect(state.requests).toContainEqual({ label: "domains:reuse", projectId: "b" }),
  );
});

it("normalizes a new cloud domain and preserves the draft when a save fails", async () => {
  state.requests.length = 0;
  state.failSave = true;
  const changed = vi.fn();
  await using _screen = await render(<NewDomainDialog open onOpenChange={changed} />);
  await page
    .getByRole("textbox", { name: "Website", exact: true })
    .fill("https://WWW.Acme.com/about");
  await expect
    .element(page.getByRole("textbox", { name: "Brand name", exact: true }))
    .toHaveValue("Acme");
  await page.getByRole("textbox", { name: "Brand name", exact: true }).fill("Our brand");
  await page
    .getByRole("textbox", { name: "Website", exact: true })
    .fill("https://www.acme.com/pricing");
  await expect
    .element(page.getByRole("textbox", { name: "Brand name", exact: true }))
    .toHaveValue("Our brand");
  await page.getByRole("button", { name: /^Platform/ }).click();
  await page.getByRole("radio", { name: "WordPress", exact: true }).click();
  await expect.element(page.getByRole("button", { name: /^Site files/ })).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("radio", { name: "Webflow", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Create domain", exact: true }).click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Create domain", exact: true }).click();
  await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(false));
  const saves = state.requests.filter((request) => request.label === "domains:configure");
  expect(saves).toHaveLength(2);
  expect(saves[1]).toEqual(saves[0]);
  expect(saves[0]).toEqual({
    label: "domains:configure",
    workspaceId: "test",
    mode: "cloud",
    website: "acme.com",
    brand: "Our brand",
    cms: "webflow",
    siteFiles: null,
  });
});

it("creates a domain before connecting a chat that has no domain", async () => {
  state.requests.length = 0;
  state.failSave = false;
  const key = "amicited.cloud.upsell";
  const previous = localStorage.getItem(key);
  const previousSession = sessionStorage.getItem(key);
  localStorage.removeItem(key);
  sessionStorage.removeItem(key);
  try {
    await using screen = await render(
      <CloudFooter
        result={{
          id: "no-domain",
          tool: "seo.site.audit",
          status: "success",
          output: { score: 75 },
        }}
      />,
    );
    await screen.getByRole("button", { name: "Connect AmICited (free)", exact: true }).click();
    await expect
      .element(page.getByRole("dialog", { name: "New domain", exact: true }))
      .toBeVisible();
    expect(
      state.requests.some(
        (request) => request.label === "cloud:oauth" || request.label === "domains:connection",
      ),
    ).toBe(false);
  } finally {
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
    if (previousSession === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, previousSession);
  }
});

it("reuses the saved migration project after a failed save and remount", async () => {
  state.requests.length = 0;
  state.failSave = true;
  state.emptyDomains = true;
  const key = "amicited.domain-migration.local.acme.com";
  localStorage.removeItem(key);
  localStorage.setItem("amicited.brand", JSON.stringify({ website: "acme.com", name: "Acme" }));
  try {
    {
      await using screen = await render(<DomainMigration />);
      await screen.getByRole("button", { name: "Add to AmICited", exact: true }).click();
      await vi.waitFor(() =>
        expect(state.requests.some((r) => r.label === "domains:save")).toBe(true),
      );
      await vi.waitFor(() => expect(localStorage.getItem(key)).toBe("created-domain"));
    }
    await using screen = await render(<DomainMigration />);
    await screen.getByRole("button", { name: "Add to AmICited", exact: true }).click();
    await vi.waitFor(() => expect(localStorage.getItem("amicited.brand")).toBeNull());
    expect(
      state.requests.filter((r) => r.label === "environment-data:projects:create-new"),
    ).toHaveLength(1);
    expect(state.requests.filter((r) => r.label === "domains:save")).toHaveLength(2);
  } finally {
    state.emptyDomains = false;
    localStorage.removeItem("amicited.brand");
    localStorage.removeItem(key);
  }
});

it("uses the chosen site folder as the T3 project workspaceRoot", async () => {
  state.emptyDomains = true;
  state.requests.length = 0;
  await using screen = await render(
    <NewDomainDialog open onOpenChange={() => {}} destination={EnvironmentId.make("local")} />,
  );
  await userEvent.fill(screen.getByLabelText("Website", { exact: true }), "site.example");
  await screen.getByRole("button", { name: /^Platform/ }).click();
  await userEvent.click(screen.getByRole("radio", { name: /^Git-based site/ }));
  const siteFiles = screen.getByRole("button", { name: /^Site files/ });
  await siteFiles.click();
  await userEvent.click(page.getByRole("radio", { name: "Folder on this computer" }));
  await expect.element(siteFiles).toHaveAttribute("aria-current", "page");
  await userEvent.click(screen.getByRole("button", { name: "Choose folder" }));
  await expect.element(screen.getByText(/Detected Next.js/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Create domain", exact: true }));
  await vi.waitFor(() =>
    expect(state.requests).toContainEqual(
      expect.objectContaining({
        label: "domains:configure",
        siteFiles: "/fixture/site",
      }),
    ),
  );
  state.emptyDomains = false;
});

it.each([
  "skip",
  "folder",
  "website",
  "close",
  "expired",
  "failed-folder",
  "git-url",
  "existing-destination",
])("isolates clone source when %s", async (transition) => {
  state.emptyDomains = true;
  state.projectRoots =
    transition === "existing-destination" ? ["/fixture/clones/first.example"] : [];
  state.requests.length = 0;
  state.clonePhase = transition === "failed-folder" ? "failed" : "done";
  const props = { open: true, onOpenChange: () => {}, destination: EnvironmentId.make("local") };
  await using screen = await render(<NewDomainDialog {...props} />);
  await userEvent.fill(screen.getByLabelText("Website", { exact: true }), "first.example");
  const siteFiles = screen.getByRole("button", { name: /^Site files/ });
  await siteFiles.click();
  await userEvent.click(page.getByRole("radio", { name: "Copy from GitHub or Git" }));
  await userEvent.fill(screen.getByRole("textbox", { name: "Git URL" }), "/fixture/bare.git");
  await userEvent.click(screen.getByRole("button", { name: "Clone site files", exact: true }));
  await expect
    .element(screen.getByRole("button", { name: "Clone site files", exact: true }))
    .toBeDisabled();
  if (transition === "expired") {
    await expect.element(screen.getByText(/Copied to/)).toBeVisible();
    state.clonePhase = null;
    await screen.rerender(<NewDomainDialog {...props} />);
    await expect
      .element(screen.getByRole("button", { name: "Create domain", exact: true }))
      .toBeEnabled();
  } else if (transition === "close") {
    await userEvent.click(screen.getByRole("button", { name: "Cancel", exact: true }));
    await expect.element(screen.getByLabelText("Website", { exact: true })).toHaveValue("");
    await siteFiles.click();
    await expect.element(screen.getByText("Reuse previously copied site files")).toBeVisible();
    return;
  } else if (transition === "existing-destination") {
    expect(state.requests.find((r) => r.remoteUrl)?.destinationPath).toBe(
      "/fixture/clones/first.example-2",
    );
    state.projectRoots = [];
    return;
  } else if (transition === "git-url") {
    await screen.getByRole("textbox", { name: "Git URL" }).fill("/fixture/other.git");
    await expect
      .element(screen.getByRole("button", { name: "Clone site files", exact: true }))
      .toBeEnabled();
    return;
  } else if (transition === "website") {
    await screen.getByRole("button", { name: "General", exact: true }).click();
    await userEvent.fill(screen.getByLabelText("Website", { exact: true }), "second.example");
    await siteFiles.click();
    await expect
      .element(screen.getByRole("button", { name: "Clone site files", exact: true }))
      .toBeEnabled();
    return;
  } else {
    await userEvent.click(
      page.getByRole("radio", {
        name: transition === "skip" ? "Skip for now" : "Folder on this computer",
      }),
    );
    if (transition !== "skip")
      await userEvent.click(screen.getByRole("button", { name: "Choose folder", exact: true }));
  }
  await userEvent.click(screen.getByRole("button", { name: "Create domain", exact: true }));
  await vi.waitFor(() =>
    expect(state.requests.some((r) => r.label === "domains:configure")).toBe(true),
  );
  if (transition === "skip")
    expect(state.requests).toContainEqual(
      expect.objectContaining({
        label: "domains:configure",
        siteFiles: null,
      }),
    );
  if (transition === "folder" || transition === "failed-folder")
    expect(state.requests).toContainEqual(
      expect.objectContaining({
        label: "domains:configure",
        siteFiles: "/fixture/site",
      }),
    );
  await expect.element(screen.getByLabelText("Website", { exact: true })).toHaveValue("");
  await siteFiles.click();
  await expect.element(screen.getByRole("radio", { name: "Skip for now" })).toBeChecked();
  state.emptyDomains = false;
});

it.each(["folder", "clone"])(
  "creates consecutive domains with independent %s sources",
  async (source) => {
    state.emptyDomains = true;
    state.clonePhase = "done";
    state.requests.length = 0;
    await using screen = await render(
      <NewDomainDialog open onOpenChange={() => {}} destination={EnvironmentId.make("local")} />,
    );
    for (const hostname of ["first.example", "second.example"]) {
      await userEvent.fill(screen.getByLabelText("Website", { exact: true }), hostname);
      await screen.getByRole("button", { name: /^Site files/ }).click();
      await userEvent.click(
        page.getByRole("radio", {
          name: source === "folder" ? "Folder on this computer" : "Copy from GitHub or Git",
        }),
      );
      if (source === "folder") {
        await userEvent.fill(
          screen.getByRole("textbox", { name: "Folder path" }),
          `/fixture/${hostname}`,
        );
        await userEvent.tab();
      } else {
        await userEvent.fill(
          screen.getByRole("textbox", { name: "Git URL" }),
          `/fixture/${hostname}.git`,
        );
        await userEvent.click(
          screen.getByRole("button", { name: "Clone site files", exact: true }),
        );
        await expect.element(screen.getByText(/^Copied to/)).toBeVisible();
      }
      await userEvent.click(screen.getByRole("button", { name: "Create domain", exact: true }));
      await expect.element(screen.getByLabelText("Website", { exact: true })).toHaveValue("");
    }
    if (source === "folder") {
      expect(state.requests.filter((r) => r.siteFiles).map((r) => r.siteFiles)).toEqual([
        "/fixture/first.example",
        "/fixture/second.example",
      ]);
    } else {
      const clones = state.requests.filter((r) => r.remoteUrl);
      expect(clones.map((r) => r.remoteUrl)).toEqual([
        "/fixture/first.example.git",
        "/fixture/second.example.git",
      ]);
      expect(clones.map((r) => r.destinationPath)).toEqual([
        "/fixture/clones/first.example",
        "/fixture/clones/second.example",
      ]);
      expect(new Set(clones.map((r) => r.projectId)).size).toBe(2);
      expect(
        state.requests.filter((r) => r.label === "domains:configure").map((r) => r.copiedProjectId),
      ).toEqual(clones.map((r) => r.projectId));
    }
    expect(
      state.requests.filter((r) => r.label === "domains:configure").map((r) => r.website),
    ).toEqual(["first.example", "second.example"]);
    state.emptyDomains = false;
  },
);

it.each(["failed-save", "reused-copy"])(
  "drops the pending project after changing folder: %s",
  async (source) => {
    state.emptyDomains = true;
    state.requests.length = 0;
    state.folderPath = "/fixture/site";
    state.clonePhase = "done";
    await using screen = await render(<NewDomainDialog open onOpenChange={() => {}} />);
    await screen.getByLabelText("Website", { exact: true }).fill("first.example");
    const siteFiles = screen.getByRole("button", { name: /^Site files/ });
    await siteFiles.click();
    await page
      .getByRole("radio", {
        name: source === "failed-save" ? "Folder on this computer" : "Copy from GitHub or Git",
      })
      .click();
    if (source === "reused-copy") {
      await screen.getByRole("textbox", { name: "Git URL" }).fill("/fixture/bare.git");
      await screen.getByRole("button", { name: "Clone site files", exact: true }).click();
      await expect.element(screen.getByText(/^Copied to/)).toBeVisible();
      await screen.getByRole("button", { name: "Cancel", exact: true }).click();
      await screen.getByLabelText("Website", { exact: true }).fill("second.example");
      await siteFiles.click();
      await screen.getByText("Reuse previously copied site files").click();
      await screen.getByRole("button", { name: "Use this copy", exact: true }).click();
    } else {
      await screen.getByRole("button", { name: "Choose folder", exact: true }).click();
      state.failSave = true;
      await screen.getByRole("button", { name: "Create domain", exact: true }).click();
      await expect.element(screen.getByRole("alert")).toBeVisible();
    }
    state.folderPath = "/fixture/other";
    await screen.getByRole("button", { name: /^Change folder/ }).click();
    await screen.getByRole("button", { name: "Create domain", exact: true }).click();
    await expect.element(screen.getByLabelText("Website", { exact: true })).toHaveValue("");
    const saves = state.requests.filter((r) => r.label === "domains:configure");
    expect(saves.at(-1)?.siteFiles).toBe("/fixture/other");
    expect(saves.at(-1)?.copiedProjectId).toBeUndefined();
    if (source === "failed-save") expect(saves[0]?.siteFiles).toBe("/fixture/site");
    state.folderPath = "/fixture/site";
    state.emptyDomains = false;
  },
);

it("consumes a reused copy after saving and preserves the first domain on reopen", async () => {
  state.emptyDomains = true;
  state.requests.length = 0;
  state.clonePhase = "done";
  const props = { open: true, onOpenChange: () => {} };
  await using screen = await render(<NewDomainDialog {...props} />);
  await screen.getByLabelText("Website", { exact: true }).fill("first.example");
  const siteFiles = screen.getByRole("button", { name: /^Site files/ });
  await siteFiles.click();
  await page.getByRole("radio", { name: "Copy from GitHub or Git" }).click();
  await screen.getByRole("textbox", { name: "Git URL" }).fill("/fixture/bare.git");
  await screen.getByRole("button", { name: "Clone site files", exact: true }).click();
  await expect.element(screen.getByText(/^Copied to/)).toBeVisible();
  await screen.getByRole("button", { name: "Cancel", exact: true }).click();
  await screen.getByLabelText("Website", { exact: true }).fill("first.example");
  await siteFiles.click();
  await screen.getByText("Reuse previously copied site files").click();
  await screen.getByRole("button", { name: "Use this copy", exact: true }).click();
  await screen.getByRole("button", { name: "Create domain", exact: true }).click();
  await expect.element(screen.getByLabelText("Website", { exact: true })).toHaveValue("");
  await screen.rerender(<NewDomainDialog {...props} open={false} />);
  await screen.rerender(<NewDomainDialog {...props} />);
  await siteFiles.click();
  await expect
    .element(screen.getByText("Reuse previously copied site files"))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "General", exact: true }).click();
  await screen.getByLabelText("Website", { exact: true }).fill("second.example");
  await screen.getByRole("button", { name: "Create domain", exact: true }).click();
  await expect.element(screen.getByLabelText("Website", { exact: true })).toHaveValue("");
  const saves = state.requests.filter((r) => r.label === "domains:configure");
  expect(saves.map((r) => r.website)).toEqual(["first.example", "second.example"]);
  expect(saves[0]?.copiedProjectId).toBeDefined();
  expect(saves[1]?.copiedProjectId).toBeUndefined();
  state.emptyDomains = false;
});

it("ignores a folder inspection that completes after a newer choice", async () => {
  state.emptyDomains = true;
  state.requests.length = 0;
  let resolveFirst!: (value: {
    _tag: "Success";
    value: { git: boolean; framework: string };
  }) => void;
  const firstPromise = new Promise<{ _tag: "Success"; value: { git: boolean; framework: string } }>(
    (resolve) => {
      resolveFirst = resolve;
    },
  );
  state.inspectPath = (path) =>
    path === "/fixture/first"
      ? firstPromise
      : Promise.resolve({ _tag: "Success", value: { git: true, framework: "Astro" } });
  try {
    await using screen = await render(<NewDomainDialog open onOpenChange={() => {}} />);
    await screen.getByLabelText("Website", { exact: true }).fill("site.example");
    await screen.getByRole("button", { name: /^Site files/ }).click();
    await page.getByRole("radio", { name: "Folder on this computer" }).click();
    const path = screen.getByRole("textbox", { name: "Folder path" });
    await path.fill("/fixture/first");
    await userEvent.tab();
    await path.fill("/fixture/second");
    await userEvent.tab();
    await expect.element(screen.getByText(/Detected Astro/)).toBeVisible();
    resolveFirst({ _tag: "Success", value: { git: true, framework: "Next.js" } });
    await screen.getByRole("button", { name: "Create domain", exact: true }).click();
    await expect.element(screen.getByLabelText("Website", { exact: true })).toHaveValue("");
    expect(state.requests.filter((r) => r.siteFiles).map((r) => r.siteFiles)).toEqual([
      "/fixture/second",
    ]);
  } finally {
    state.inspectPath = null;
    state.emptyDomains = false;
  }
});

it.each(["new", "existing"])(
  "runs a free audit before setting up AI apps (website: %s)",
  async (website) => {
    const { cache, publish } = await import("./marketingDomainStore");
    const { MarketingSetupHost } = await import("./marketingSetup");
    cache.clear();
    state.emptyDomains = true;
    state.connected = false;
    state.projectRoots = [];
    state.requests.length = 0;
    state.threadSelections.length = 0;
    try {
      await using screen = await render(<MarketingSetupHost />);
      state.connected = true;
      await screen.rerender(
        <MarketingSetupHost>
          <span />
        </MarketingSetupHost>,
      );
      await expect
        .element(screen.getByRole("heading", { name: "Add your website", exact: true }))
        .toBeVisible();
      expect(state.requests.some((r) => r.label === "setup:read")).toBe(true);
      expect(screen.getByRole("button", { name: "Skip", exact: true }).query()).toBeNull();
      const next = screen.getByRole("button", { name: "Continue", exact: true });
      await expect.element(next).toBeDisabled();
      if (website === "new") {
        await expect
          .element(screen.getByRole("button", { name: /^Platform.*Not sure/ }))
          .toHaveAttribute("aria-expanded", "false");
        await expect
          .element(screen.getByRole("button", { name: /^Site files.*None/ }))
          .toHaveAttribute("aria-expanded", "false");
        await screen.getByRole("textbox", { name: "Website", exact: true }).fill("flowhunt.io");
        await screen.getByRole("textbox", { name: "Brand name", exact: true }).fill("");
        await next.click();
        await expect
          .element(screen.getByRole("heading", { name: "Check your website" }))
          .toBeVisible();
        publish("local", [
          {
            projectId: "created-domain",
            hostname: "flowhunt.io",
            brand: "Flowhunt",
            connectionRef: "created-domain",
          },
        ]);
      } else {
        state.emptyDomains = false;
        publish("local", [
          {
            projectId: "first-domain",
            hostname: "flowhunt.io",
            brand: "Flowhunt",
            connectionRef: "first-domain",
          },
        ]);
        await screen.getByRole("button", { name: "flowhunt.io", exact: true }).click();
      }
      await screen.getByRole("button", { name: "Run local audit" }).click();
      await expect.element(screen.getByText("72/100", { exact: true })).toBeVisible();
      if (website === "new")
        expect(state.requests).toContainEqual({
          label: "domains:configure",
          workspaceId: "test",
          mode: "cloud",
          website: "flowhunt.io",
          brand: "Flowhunt",
          cms: "unknown",
          siteFiles: null,
        });
      await screen.getByRole("button", { name: "Set up tracking", exact: true }).click();
      await expect.element(screen.getByRole("region", { name: "AI apps" })).toBeVisible();
      await expect.element(screen.getByText("3 of 5 connected", { exact: true })).toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: "Continue", exact: true }))
        .toBeEnabled();
      expect(state.threadSelections).toEqual([]);
    } finally {
      state.emptyDomains = false;
      state.connected = true;
      cache.clear();
    }
  },
);

it.each([false, true])(
  "opens an existing hostname without creating another domain (inline: %s)",
  async (inline) => {
    state.emptyDomains = false;
    state.requests.length = 0;
    state.threadSelections.length = 0;
    const changed = vi.fn();
    const created = vi.fn();
    await using screen = await render(
      <NewDomainDialog
        open
        inline={inline}
        onOpenChange={changed}
        {...(inline ? { onCreated: created } : {})}
      />,
    );
    await screen.getByLabelText("Website", { exact: true }).fill("https://www.a.example/pricing");
    await expect.element(screen.getByText("a.example is already added.")).toBeVisible();
    await screen.getByRole("button", { name: "Open it", exact: true }).click();
    await vi.waitFor(() => expect(inline ? created : changed).toHaveBeenCalled());
    expect(
      state.requests.filter(
        (r) =>
          r.label === "environment-data:projects:create-new" || r.label === "domains:configure",
      ),
    ).toEqual([]);
    expect(state.threadSelections).toHaveLength(inline ? 0 : 1);
    if (inline) expect(created).toHaveBeenCalledWith("a");
  },
);

it("finishes paid setup without creating a first-check thread", async () => {
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.access = "full";
  state.emptyDomains = false;
  state.firstCheckCalls.length = 0;
  try {
    await using screen = await render(<MarketingSetupHost />);
    await expect.element(screen.getByRole("heading", { name: "Check your website" })).toBeVisible();
    await screen.getByRole("button", { name: "Set up tracking", exact: true }).click();
    await expect
      .element(screen.getByRole("heading", { name: "AI agents that grow your sales" }))
      .toBeVisible();
    await screen.getByRole("button", { name: "Continue", exact: true }).click();
    await expect
      .element(screen.getByRole("region", { name: "Assistant setup" }))
      .not.toBeInTheDocument();
    expect(state.firstCheckCalls).toEqual([]);
  } finally {
    state.access = "free";
    cache.clear();
  }
});

function setupWebsitePicker() {
  state.connected = true;
  state.access = "free";
  state.emptyDomains = true;
  state.workspaceId = "test";
  state.requests.length = 0;
  state.workspaces = [
    { id: "side", name: "Side project", plan: "Starter" },
    { id: "test", name: "Acme", plan: "Free" },
  ];
  state.loadWebsites = null;
  state.cloudPrompts = [];
  state.importedWebsite = null;
  return {
    [Symbol.dispose]() {
      state.emptyDomains = false;
      state.workspaces = [];
      state.workspaceId = "test";
      state.loadWebsites = null;
      state.cloudPrompts = [];
      state.importedWebsite = null;
    },
  };
}

const ownWebsite = { workspaceId: "test", hostname: "acme.example", domainId: "acme-domain" };
const otherWebsite = {
  workspaceId: "side",
  hostname: "northwind.example",
  domainId: "side-domain",
};

it("finds websites added to an empty workspace when onboarding regains focus", async () => {
  using _fixture = setupWebsitePicker();
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.workspaces = state.workspaces.filter(({ id }) => id === "test");
  state.loadWebsites = async () => ({ _tag: "Success", value: [] });
  await using screen = await render(<MarketingSetupHost />);
  const addWebsite = screen.getByRole("heading", { name: "Add your website" });
  await expect.element(addWebsite).toBeVisible();

  let finishRefresh!: () => void;
  const refreshed = new Promise<void>((resolve) => {
    finishRefresh = resolve;
  });
  state.loadWebsites = async () => {
    await refreshed;
    return { _tag: "Success", value: [ownWebsite] };
  };
  using _now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + LIVE_REFRESH_MIN_INTERVAL_MS);
  await act(() => window.dispatchEvent(new Event("focus")));
  await expect.element(addWebsite).toBeVisible();
  await expect.element(screen.getByText("Loading websites…")).not.toBeInTheDocument();

  finishRefresh();
  await expect.element(screen.getByText(ownWebsite.hostname, { exact: true })).toBeVisible();
});

it("loads five workspaces independently and retries only the failed group", async () => {
  using _fixture = setupWebsitePicker();
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.workspaces.push(
    { id: "third", name: "Third", plan: "Free" },
    { id: "fourth", name: "Fourth", plan: "Agency" },
    { id: "fifth", name: "Fifth", plan: "Free" },
  );
  let failSide!: (failure: { _tag: "Failure" }) => void;
  const side = new Promise<{ _tag: "Failure" }>((resolve) => {
    failSide = resolve;
  });
  const load = vi.fn(async (workspaceId: string) =>
    workspaceId === "side"
      ? await side
      : { _tag: "Success" as const, value: workspaceId === "test" ? [ownWebsite] : [] },
  );
  state.loadWebsites = load;
  await using screen = await render(<MarketingSetupHost />);
  await expect.element(screen.getByRole("heading", { name: "Pick a website" })).toBeVisible();
  const current = screen.getByRole("region", { name: "Acme" });
  const other = screen.getByRole("region", { name: "Side project" });
  await expect.element(current.getByRole("heading")).toHaveTextContent("Acme · Free · current");
  await expect.element(current.getByRole("button", { name: "Pick", exact: true })).toBeVisible();
  await expect.element(other.getByRole("status")).toHaveTextContent("Loading websites…");
  expect(load.mock.calls.map(([id]) => id)).toEqual(["test", "side", "third", "fourth", "fifth"]);
  failSide({ _tag: "Failure" });
  await expect
    .element(other.getByRole("alert").getByText("Couldn't load this workspace's websites"))
    .toBeVisible();
  load.mockResolvedValueOnce({
    _tag: "Success",
    value: [{ ...otherWebsite, hostname: ownWebsite.hostname }],
  });
  await other.getByRole("button", { name: "Retry" }).click();
  await expect.element(other.getByRole("button", { name: "Switch and pick" })).toBeVisible();
  await expect.element(current.getByRole("button", { name: "Pick", exact: true })).toBeVisible();
  expect(load.mock.calls.map(([id]) => id)).toEqual([
    "test",
    "side",
    "third",
    "fourth",
    "fifth",
    "side",
  ]);
  expect(state.requests.filter((request) => request.label === "setup:cloud-prompts")).toEqual([]);
});

it("searches six workspaces and loads websites only for the chosen workspace", async () => {
  using _fixture = setupWebsitePicker();
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.workspaces.push(
    ...["Three", "Four", "Five", "Six"].map((name) => ({
      id: name.toLowerCase(),
      name,
      plan: "Free",
    })),
  );
  state.loadWebsites = async () => ({ _tag: "Success", value: [otherWebsite] });
  await using screen = await render(<MarketingSetupHost />);
  await expect.element(screen.getByRole("heading", { name: "Pick a workspace" })).toBeVisible();
  await expect
    .element(screen.getByText("You have 6 workspaces. Pick one to see its websites."))
    .toBeVisible();
  const workspaces = screen.getByRole("list");
  await expect
    .element(workspaces.getByRole("button").first())
    .toHaveAccessibleName(/Acme Free · current/);
  expect(state.requests.filter((request) => request.label === "setup:cloud-websites")).toEqual([]);
  await screen.getByRole("textbox", { name: "Search workspaces" }).fill("side");
  await expect.element(workspaces.getByRole("button", { name: /Acme/ })).not.toBeInTheDocument();
  await workspaces.getByRole("button", { name: /Side project/ }).click();
  await expect.element(screen.getByText("Side project · Starter", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Pick", exact: true })).toBeVisible();
  expect(state.requests.filter((request) => request.label === "setup:cloud-websites")).toEqual([
    { label: "setup:cloud-websites", workspaceId: "side" },
  ]);
  await screen.getByRole("button", { name: "Workspaces", exact: true }).click();
  await expect.element(screen.getByRole("heading", { name: "Pick a workspace" })).toBeVisible();
});

it("switches to the picked website's workspace, imports there after remount, and loads its prompts", async () => {
  using _fixture = setupWebsitePicker();
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.loadWebsites = async (id) => ({
    _tag: "Success",
    value: id === "side" ? [otherWebsite] : [],
  });
  state.cloudPrompts = ["Which products should I compare?"];
  await using screen = await render(<MarketingSetupHost />);
  await screen.getByRole("button", { name: "Switch and pick", exact: true }).click();
  await expect.element(screen.getByText(/AmICited workspace\s*Side project/)).toBeVisible();
  await screen.getByRole("button", { name: /^Site files/ }).click();
  await screen.getByRole("radio", { name: "Folder on this computer" }).click();
  await screen.getByRole("button", { name: "Choose folder" }).click();
  await expect.element(screen.getByText(/Detected Next.js/)).toBeVisible();
  await screen.getByRole("button", { name: "Continue", exact: true }).click();
  await expect.element(screen.getByRole("heading", { name: "Check your website" })).toBeVisible();
  expect(
    state.requests.filter(({ label }) =>
      ["account:switch", "domains:configure", "setup:cloud-prompts"].includes(label),
    ),
  ).toEqual([
    { label: "account:switch", workspaceId: "side" },
    {
      label: "domains:configure",
      website: "northwind.example",
      workspaceId: "side",
      mode: "cloud",
      domainId: "side-domain",
      brand: "Northwind",
      cms: "git",
      siteFiles: "/fixture/site",
    },
    { label: "setup:cloud-prompts", workspaceId: "side", domainId: "side-domain" },
  ]);
  await screen.getByRole("button", { name: "Set up tracking", exact: true }).click();
  await screen.getByRole("button", { name: "Continue", exact: true }).click();
  await expect
    .element(screen.getByRole("list", { name: "Initial prompts" }))
    .toHaveTextContent("Which products should I compare?");
});

it("offers to use an existing website in another workspace and keeps the add form when dismissed", async () => {
  using _fixture = setupWebsitePicker();
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.loadWebsites = async (id) => ({
    _tag: "Success",
    value: id === "side" ? [otherWebsite] : [],
  });
  await using screen = await render(<MarketingSetupHost />);
  await expect.element(screen.getByRole("button", { name: "Switch and pick" })).toBeVisible();
  await screen.getByRole("button", { name: "Add a new website" }).click();
  await screen.getByLabelText("Domain source").selectOptions("local");
  const website = screen.getByLabelText("Website", { exact: true });
  await website.fill("https://www.northwind.example/about");
  await expect
    .element(screen.getByText("northwind.example is already in Side project."))
    .toBeVisible();
  await screen.getByRole("button", { name: "or add it here too" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Switch and use it" }))
    .not.toBeInTheDocument();
  await expect.element(website).toHaveValue("https://www.northwind.example/about");
  await website.fill("northwind.example");
  await screen.getByRole("button", { name: "Switch and use it" }).click();
  await screen.getByRole("button", { name: "Continue", exact: true }).click();
  await expect.element(screen.getByRole("heading", { name: "Check your website" })).toBeVisible();
});

it.each([true, false])(
  "labels view-only workspaces and hides Add (can list: %s)",
  async (canList) => {
    using _fixture = setupWebsitePicker();
    const { cache } = await import("./marketingDomainStore");
    const { MarketingSetupHost } = await import("./marketingSetup");
    cache.clear();
    state.workspaces[1] = { id: "test", name: "Acme", plan: "Agency", canCreateDomains: false };
    state.loadWebsites = async (id) =>
      id === "test" && !canList
        ? { _tag: "Failure" }
        : { _tag: "Success", value: id === "test" ? [ownWebsite] : [] };
    await using screen = await render(<MarketingSetupHost />);
    const workspace = screen.getByRole("region", { name: "Acme" });
    await expect.element(workspace.getByText("View only", { exact: true })).toBeVisible();
    if (canList) {
      await expect
        .element(workspace.getByRole("button", { name: "Pick", exact: true }))
        .toBeVisible();
    } else {
      await expect.element(workspace.getByRole("alert")).toBeVisible();
    }
    await expect
      .element(screen.getByRole("button", { name: "Add a new website" }))
      .not.toBeInTheDocument();
  },
);

it("links an existing cloud domain when the active workspace has reached its limit", async () => {
  using _fixture = setupWebsitePicker();
  state.workspaces[1] = { id: "test", name: "Acme", plan: "Trial" };
  state.loadWebsites = async () => ({
    _tag: "Success",
    value: [{ ...ownWebsite, brand: "Acme Cloud" }],
  });
  await using screen = await render(<NewDomainDialog open onOpenChange={() => {}} />);
  await expect.element(screen.getByText(/AmICited workspace\s*Acme/)).toBeVisible();
  await expect.element(screen.getByText(/plan has no room/)).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Create domain", exact: true }))
    .toBeDisabled();
  await screen.getByLabelText("Domain source").selectOptions("acme-domain");
  await expect
    .element(screen.getByLabelText("Website", { exact: true }))
    .toHaveValue("acme.example");
  await expect
    .element(screen.getByLabelText("Brand name", { exact: true }))
    .toHaveValue("Acme Cloud");
  await screen.getByRole("button", { name: "Use domain", exact: true }).click();
  await vi.waitFor(() =>
    expect(state.requests).toContainEqual(
      expect.objectContaining({
        label: "domains:configure",
        mode: "cloud",
        workspaceId: "test",
        domainId: "acme-domain",
      }),
    ),
  );
});

it("changes the site folder on a connected domain", async () => {
  using _fixture = setupWebsitePicker();
  const saved = vi.fn();
  await using screen = await render(
    <NewDomainDialog
      open
      onOpenChange={() => {}}
      onCreated={saved}
      editing={{
        projectId: "original",
        hostname: "acme.example",
        brand: "Acme",
        connectionRef: "original",
        domainId: "acme-domain",
        siteFiles: "/old/site",
        workspaceId: "test",
      }}
    />,
  );
  await expect
    .element(screen.getByRole("button", { name: "General", exact: true }))
    .toHaveAttribute("aria-current", "page");
  await screen.getByRole("button", { name: "Site files", exact: true }).click();
  await expect.element(screen.getByLabelText("Folder path")).toHaveValue("/old/site");
  await screen.getByRole("button", { name: "Change folder" }).click();
  await expect.element(screen.getByLabelText("Folder path")).toHaveValue("/fixture/site");
  await expect.element(screen.getByText("/old/site", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Save domain" }).click();
  await vi.waitFor(() => expect(saved).toHaveBeenCalledWith("original"));
  expect(state.requests).toContainEqual(
    expect.objectContaining({
      label: "domains:configure",
      mode: "edit",
      workspaceId: "test",
      projectId: "original",
      siteFiles: "/fixture/site",
    }),
  );
});
