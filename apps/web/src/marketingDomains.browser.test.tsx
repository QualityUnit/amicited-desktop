vi.mock("./components/settings/useSettingsProjectGroups", () => ({
  useSettingsProjectGroups: () => [],
}));
vi.mock("./amicited/SetupTrackingPrompts", () => ({
  SetupTrackingPrompts: ({
    cloudPrompts,
    onComplete,
  }: {
    cloudPrompts: readonly string[];
    onComplete(config: object): Promise<void>;
  }) => (
    <>
      <ul aria-label="Excluded cloud prompts">
        {cloudPrompts.map((prompt) => (
          <li key={prompt}>{prompt}</li>
        ))}
      </ul>
      <button type="button" onClick={() => void onComplete({})}>
        Run first check
      </button>
    </>
  ),
}));
vi.mock("./amicited/siteAuditState", async (original) => ({
  ...(await original<typeof import("./amicited/siteAuditState")>()),
  useIssues: () => ({ issues: [], audits: [] }),
}));
vi.mock("./amicited/amicitedTracking", () => ({
  useTracking: () => ({
    environmentId: "local",
    loaded: true,
    snapshot: { configs: [], country: "SK", usage: { used: 0, limit: 20 } },
  }),
  countryName: (code: string) => new Intl.DisplayNames(["en"], { type: "region" }).of(code),
  useFirstCheckChat: () => async () => {
    state.firstCheckCalls.push("create");
    return "first-check";
  },
}));
vi.mock("./amicited/amicitedConnections", () => ({
  ConnectAiAppsGrid: () => <section aria-label="AI apps">Connect your AI apps</section>,
  useConnections: () => ({ loaded: true, snapshot: { connections: [] } }),
}));
import { useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { CloudFooter } from "./rpc/amicitedCloud";
import "./index.css";
import { page, userEvent } from "vite-plus/test/browser";
import * as Cause from "effect/Cause";
import { expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import type { Connection } from "@amicited/cloud-client/model";
import type { Cms } from "@amicited/cloud-client/domainModel";
import type { CloudWebsite } from "@amicited/cloud-client/rpc";
import { pageCloudWebsites } from "@amicited/cloud-client/setup";
import { act, render } from "../test/render";
import { LIVE_REFRESH_MIN_INTERVAL_MS } from "./hooks/useLiveRefresh";
type WorkspaceSearchReply =
  | {
      _tag: "Success";
      value: {
        workspaces: readonly { id: string; name: string; ownerEmail?: string }[];
        nextCursor?: string;
      };
    }
  | { _tag: "Failure" };
const state = vi.hoisted(() => ({
  projectRoots: [] as string[],
  threadSelections: [] as unknown[],
  connected: true,
  access: "free" as "free" | "full",
  firstCheckCalls: [] as string[],
  submitted: [] as unknown[],
  auditFailure: false,
  assistantReady: true,
  folderPath: "/fixture/site",
  inspectPath: null as
    | null
    | ((path: string) => Promise<{ _tag: "Success"; value: { git: boolean; framework: string } }>),
  clonePhase: "done" as "done" | "failed" | null,
  connections: new Map<string, Connection>(),
  failSave: false,
  emptyDomains: false,
  detectedCms: "unknown" as Cms,
  workspaces: [] as Array<{
    id: string;
    name: string;
    plan: string;
    ownerEmail?: string;
    email?: string;
    canCreateDomains?: boolean;
  }>,
  currentWorkspaceId: "test",
  beforeWorkspaceSelect: null as null | ((id: string) => Promise<boolean>),
  workspacePage: null as null | ((query: string, cursor?: string) => Promise<WorkspaceSearchReply>),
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
  useEnvironmentProviders: () =>
    new Map([
      [
        "local",
        state.assistantReady
          ? [
              {
                instanceId: "codex",
                driver: "codex",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                models: [],
              },
            ]
          : [],
      ],
    ]),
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
vi.mock("./amicited/amicitedAccount", async (original) => {
  const [{ useEffect }, { useSelectAmicitedWorkspace }] = await Promise.all([
    import("react"),
    original<typeof import("./amicited/amicitedAccount")>(),
  ]);
  return {
    SetupAccountSwitch: () => null,
    useSelectAmicitedWorkspace,
    OlderWebsites: ({ onCount }: { onCount(count: number): void }) => {
      useEffect(() => onCount(0), [onCount]);
      return null;
    },
    useAmicitedAccount: () => {
      const workspaces = (
        state.workspaces.length ? state.workspaces : [{ id: "test", name: "Acme", plan: "Pro" }]
      ).map((workspace) => ({ ...workspace, access: state.access }));
      return {
        environmentId: "local",
        account: { workspaces, accountWide: true },
        current: workspaces.find(({ id }) => id === state.currentWorkspaceId),
      };
    },
  };
});
vi.mock("./marketing", () => ({
  MarketingSubscriptions: ({ onSelected }: { onSelected: () => void }) => (
    <button
      onClick={() => {
        state.assistantReady = true;
        onSelected();
      }}
    >
      Use ChatGPT
    </button>
  ),
}));
vi.mock("./hooks/useThreadRouteTarget", async (original) => ({
  ...(await original<typeof import("./hooks/useThreadRouteTarget")>()),
  useThreadRouteTarget: () => null,
}));
vi.mock("./hooks/useSettings", async (original) => ({
  ...(await original<typeof import("./hooks/useSettings")>()),
  usePrimarySettings: () => ({
    textGenerationModelSelection: { instanceId: "codex", model: "gpt-6-luna" },
    defaultModelSelection: state.assistantReady
      ? { instanceId: "codex", model: "gpt-6.1-sol" }
      : null,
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
        answers?: unknown;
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
        query?: string;
        cursor?: string;
        offset?: number;
        limit?: number;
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
      if (command.label === "setup:prepare")
        return {
          _tag: "Success",
          value: {
            reviewId: "review",
            needsProfile: state.access === "full",
            limit: 5,
            prompts: state.cloudPrompts.length
              ? state.cloudPrompts
              : ["Best analytics tool?", "Alternatives?"],
            saved: false,
            activationRequired: false,
          },
        };
      if (command.label === "setup:start") state.submitted.push(input?.answers);
      if (command.label === "setup:audit" && state.auditFailure)
        return { _tag: "Failure", cause: Cause.fail(new Error("Assistant unavailable")) };
      if (command.label === "setup:read") return { _tag: "Success", value: { finished: false } };
      if (command.label === "setup:cloud-websites") {
        const loaded = (await state.loadWebsites?.(input?.workspaceId ?? "")) ?? {
          _tag: "Success",
          value: [],
        };
        return loaded._tag === "Success"
          ? { _tag: "Success", value: pageCloudWebsites(loaded.value, input) }
          : loaded;
      }
      if (command.label === "account:selectWorkspace") {
        const workspaceId = input?.workspaceId;
        if (
          !workspaceId ||
          (state.beforeWorkspaceSelect && !(await state.beforeWorkspaceSelect(workspaceId)))
        ) {
          return {
            _tag: "Failure",
            cause: Cause.fail(new Error("Could not select the workspace.")),
          };
        }
        state.currentWorkspaceId = workspaceId;
        return {
          _tag: "Success",
          value: {
            state: "signed_in",
            currentWorkspaceId: workspaceId,
            signingIn: false,
            workspaces: state.workspaces,
          },
        };
      }
      if (command.label === "account:searchWorkspaces") {
        const term = input?.query?.trim().toLowerCase() ?? "";
        if (state.workspacePage) return state.workspacePage(term, input?.cursor);
        return {
          _tag: "Success",
          value: {
            workspaces: state.workspaces
              .filter((w) => w.name.toLowerCase().includes(term))
              .map(({ id, name }) => ({ id, name })),
          },
        };
      }
      if (command.label === "setup:cloud-prompts")
        return { _tag: "Success", value: state.cloudPrompts };
      if (command.label === "domains:list" && state.importedWebsite)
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
      if (command.label === "domains:detectPlatform")
        return { _tag: "Success", value: state.detectedCms };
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
            ...(input?.website === "flowhunt.io" ? { domainId: "new-domain" } : {}),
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
              ...(state.access === "full" ? { domainId: "cloud-" + projectId } : {}),
              brand: projectId,
              connectionRef: projectId,
              workspaceId: "test",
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

it("normalizes a new domain, detects its platform and preserves the draft when a save fails", async () => {
  state.requests.length = 0;
  state.failSave = true;
  state.detectedCms = "shopify";
  const changed = vi.fn();
  try {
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
    await expect.element(page.getByText("Shopify", { exact: true })).toBeVisible();
    expect(
      state.requests.filter((r) => r.label === "domains:detectPlatform").map((r) => r.website),
    ).toEqual(["acme.com"]);
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await page.getByRole("radio", { name: "Webflow", exact: true }).click();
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
  } finally {
    state.detectedCms = "unknown";
  }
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

const editable = {
  projectId: "first",
  hostname: "first.example",
  brand: "First",
  connectionRef: "first",
  domainId: "first-domain",
  workspaceId: "test",
};

it.each(["skip", "folder", "close", "expired", "failed-folder", "git-url", "existing-destination"])(
  "isolates clone source when %s",
  async (transition) => {
    state.projectRoots =
      transition === "existing-destination" ? ["/fixture/clones/first.example"] : [];
    state.requests.length = 0;
    state.clonePhase = transition === "failed-folder" ? "failed" : "done";
    const props = {
      open: true,
      onOpenChange: () => {},
      destination: EnvironmentId.make("local"),
      editing: editable,
    };
    await using screen = await render(<NewDomainDialog {...props} />);
    await screen.getByRole("button", { name: "Copy from GitHub or Git", exact: true }).click();
    await userEvent.fill(screen.getByRole("textbox", { name: "Git URL" }), "/fixture/bare.git");
    const copy = screen.getByRole("button", { name: "Copy site files", exact: true });
    await userEvent.click(copy);
    await expect.element(copy).toBeDisabled();
    if (transition === "expired") {
      await expect.element(screen.getByText(/Copied to/)).toBeVisible();
      state.clonePhase = null;
      await screen.rerender(<NewDomainDialog {...props} />);
      await expect
        .element(screen.getByRole("button", { name: "Save domain", exact: true }))
        .toBeEnabled();
    } else if (transition === "close") {
      await userEvent.click(screen.getByRole("button", { name: "Cancel", exact: true }));
      await expect.element(screen.getByText(/^Not connected/)).toBeVisible();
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
      await expect.element(copy).toBeEnabled();
      return;
    } else if (transition === "skip") {
      await userEvent.click(screen.getByRole("button", { name: "Remove site files", exact: true }));
    } else {
      await userEvent.click(screen.getByRole("button", { name: /^Choose folder/ }));
      await expect.element(screen.getByText(/Detected Next.js/)).toBeVisible();
    }
    await userEvent.click(screen.getByRole("button", { name: "Save domain", exact: true }));
    await vi.waitFor(() =>
      expect(state.requests.some((r) => r.label === "domains:configure")).toBe(true),
    );
    if (transition === "skip")
      expect(state.requests).toContainEqual(
        expect.objectContaining({ label: "domains:configure", siteFiles: null }),
      );
    if (transition === "folder" || transition === "failed-folder")
      expect(state.requests).toContainEqual(
        expect.objectContaining({ label: "domains:configure", siteFiles: "/fixture/site" }),
      );
    await expect.element(screen.getByText(/^Not connected/)).toBeVisible();
  },
);

it.each(["failed-save", "reused-copy"])(
  "drops the pending project after changing folder: %s",
  async (source) => {
    state.requests.length = 0;
    state.folderPath = "/fixture/site";
    state.clonePhase = "done";
    await using screen = await render(
      <NewDomainDialog open onOpenChange={() => {}} editing={editable} />,
    );
    if (source === "reused-copy") {
      await screen.getByRole("button", { name: "Copy from GitHub or Git", exact: true }).click();
      await screen.getByRole("textbox", { name: "Git URL" }).fill("/fixture/bare.git");
      await screen.getByRole("button", { name: "Copy site files", exact: true }).click();
      await expect.element(screen.getByText(/^Copied to/)).toBeVisible();
      await screen.getByRole("button", { name: "Cancel", exact: true }).click();
      await screen.getByText("Reuse previously copied site files").click();
      await screen.getByRole("button", { name: "Use this copy", exact: true }).click();
    } else {
      await screen.getByRole("button", { name: /^Choose folder/ }).click();
      await expect.element(screen.getByText(/Detected Next.js/)).toBeVisible();
      state.failSave = true;
      await screen.getByRole("button", { name: "Save domain", exact: true }).click();
      await expect.element(screen.getByRole("alert")).toBeVisible();
    }
    state.folderPath = "/fixture/other";
    await screen.getByRole("button", { name: /^Change folder/ }).click();
    await expect.element(screen.getByText("/fixture/other", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "Save domain", exact: true }).click();
    await expect.element(screen.getByText(/^Not connected/)).toBeVisible();
    const saves = state.requests.filter((r) => r.label === "domains:configure");
    expect(saves.at(-1)?.siteFiles).toBe("/fixture/other");
    expect(saves.at(-1)?.copiedProjectId).toBeUndefined();
    if (source === "failed-save") expect(saves[0]?.siteFiles).toBe("/fixture/site");
    state.folderPath = "/fixture/site";
  },
);

it("consumes a reused copy after saving and does not offer it again", async () => {
  state.requests.length = 0;
  state.clonePhase = "done";
  const props = { open: true, onOpenChange: () => {}, editing: editable };
  await using screen = await render(<NewDomainDialog {...props} />);
  await screen.getByRole("button", { name: "Copy from GitHub or Git", exact: true }).click();
  await screen.getByRole("textbox", { name: "Git URL" }).fill("/fixture/bare.git");
  await screen.getByRole("button", { name: "Copy site files", exact: true }).click();
  await expect.element(screen.getByText(/^Copied to/)).toBeVisible();
  await screen.getByRole("button", { name: "Cancel", exact: true }).click();
  await screen.getByText("Reuse previously copied site files").click();
  await screen.getByRole("button", { name: "Use this copy", exact: true }).click();
  await screen.getByRole("button", { name: "Save domain", exact: true }).click();
  await expect.element(screen.getByText(/^Not connected/)).toBeVisible();
  await screen.rerender(<NewDomainDialog {...props} open={false} />);
  await screen.rerender(<NewDomainDialog {...props} />);
  await expect
    .element(screen.getByText("Reuse previously copied site files"))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Save domain", exact: true }).click();
  await vi.waitFor(() =>
    expect(state.requests.filter((r) => r.label === "domains:configure")).toHaveLength(2),
  );
  const saves = state.requests.filter((r) => r.label === "domains:configure");
  expect(saves[0]?.copiedProjectId).toBeDefined();
  expect(saves[1]?.copiedProjectId).toBeUndefined();
});

it("ignores a folder inspection that completes after a newer choice", async () => {
  state.requests.length = 0;
  state.folderPath = "";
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
    await using screen = await render(
      <NewDomainDialog open onOpenChange={() => {}} editing={editable} />,
    );
    await screen.getByRole("button", { name: /^Choose folder/ }).click();
    const path = screen.getByRole("textbox", { name: "Folder path" });
    await path.fill("/fixture/first");
    await userEvent.tab();
    await path.fill("/fixture/second");
    await userEvent.tab();
    await expect.element(screen.getByText(/Detected Astro/)).toBeVisible();
    resolveFirst({ _tag: "Success", value: { git: true, framework: "Next.js" } });
    await screen.getByRole("button", { name: "Save domain", exact: true }).click();
    await expect.element(screen.getByText(/^Not connected/)).toBeVisible();
    expect(state.requests.filter((r) => r.siteFiles).map((r) => r.siteFiles)).toEqual([
      "/fixture/second",
    ]);
  } finally {
    state.inspectPath = null;
    state.folderPath = "/fixture/site";
  }
});

it.each(["new", "existing"])(
  "offers cloud prompts for new domains and local tracking for unlinked websites (%s)",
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
        .element(screen.getByRole("heading", { name: "What’s your website?", exact: true }))
        .toBeVisible();
      expect(state.requests.some((r) => r.label === "setup:read")).toBe(true);
      expect(screen.getByRole("button", { name: "Skip", exact: true }).query()).toBeNull();
      const next = screen.getByRole("button", { name: "Continue", exact: true });
      await expect.element(next).toBeDisabled();
      if (website === "new") {
        const country = screen.getByLabelText("Target country");
        const site = screen.getByRole("textbox", { name: "Website", exact: true });
        await site.fill("flowhunt.sk");
        await expect.element(country).toHaveTextContent("🇸🇰Slovakia");
        await country.click();
        await page.getByLabelText("Search countries").fill("canad");
        await userEvent.keyboard("{Enter}");
        await site.fill("flowhunt.io");
        await expect.element(country).toHaveTextContent("🇨🇦Canada");
        await expect.element(screen.getByText("Platform not detected")).toBeVisible();
        await screen.getByRole("button", { name: /^Choose folder/ }).click();
        await expect.element(screen.getByLabelText("Folder path")).toHaveValue("/fixture/site");
        await screen.getByRole("button", { name: "Remove site files" }).click();
        await expect.element(next).toBeEnabled();
        await screen.getByRole("textbox", { name: "Brand name", exact: true }).fill("");
        await next.click();
        await vi.waitFor(() =>
          expect(state.requests.some((r) => r.label === "domains:configure")).toBe(true),
        );
        publish("local", [
          {
            projectId: "created-domain",
            workspaceId: "test",
            domainId: "new-domain",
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
      if (website === "new") {
        await expect
          .element(screen.getByRole("heading", { name: "Review your prompts" }))
          .toBeVisible();
        await expect.element(screen.getByText(/· Canada/)).toBeVisible();
        await expect
          .element(screen.getByRole("button", { name: "Use free local tracking" }))
          .not.toBeInTheDocument();
        await expect
          .element(screen.getByRole("button", { name: "Start checks and audit" }))
          .toBeVisible();
        return;
      }
      await expect.element(screen.getByRole("region", { name: "AI apps" })).toBeVisible();
      await expect.element(screen.getByText("2 of 5 selected", { exact: true })).toBeVisible();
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

it("starts selected cloud checks before the agent and retries the audit without buying another check", async () => {
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.access = "full";
  state.emptyDomains = false;
  state.requests.length = 0;
  state.submitted.length = 0;
  state.auditFailure = true;
  try {
    await using screen = await render(<MarketingSetupHost />);
    await screen.getByRole("checkbox", { name: "Track Alternatives?" }).click();
    await screen.getByRole("button", { name: "Continue", exact: true }).click();
    await expect.element(screen.getByRole("heading", { name: "A bit about you" })).toBeVisible();
    const start = screen.getByRole("button", { name: "Start checks and audit" });
    await expect.element(start).toBeDisabled();
    await screen.getByRole("radio", { name: "Google" }).click();
    expect(state.submitted).toEqual([]);
    await start.click();
    await expect.element(screen.getByRole("button", { name: "Retry audit" })).toBeVisible();
    expect(state.submitted).toMatchObject([
      { prompts: ["Best analytics tool?"], profile: { channel: "G" } },
    ]);
    state.auditFailure = false;
    await screen.getByRole("button", { name: "Retry audit" }).click();
    await vi.waitFor(() =>
      expect(
        state.requests
          .filter(({ label }) => ["setup:start", "setup:audit", "setup:write"].includes(label))
          .map((r) => r.label),
      ).toEqual(["setup:start", "setup:audit", "setup:audit", "setup:write"]),
    );
  } finally {
    state.access = "free";
    state.auditFailure = false;
    cache.clear();
  }
});

function setupWebsitePicker() {
  state.connected = true;
  state.access = "free";
  state.emptyDomains = true;
  state.requests.length = 0;
  state.workspaces = [
    { id: "side", name: "Side project", plan: "Starter" },
    { id: "test", name: "Acme", plan: "Free" },
  ];
  state.currentWorkspaceId = "test";
  state.beforeWorkspaceSelect = null;
  state.loadWebsites = null;
  state.cloudPrompts = [];
  state.importedWebsite = null;
  return {
    [Symbol.dispose]() {
      state.emptyDomains = false;
      state.assistantReady = true;
      state.workspaces = [];
      state.workspacePage = null;
      state.currentWorkspaceId = "test";
      state.beforeWorkspaceSelect = null;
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

it("leaves empty workspace setup without completing it and lets the user reopen it", async () => {
  using _fixture = setupWebsitePicker();
  const { cache, lastDomains } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  lastDomains.clear();
  state.loadWebsites = async () => ({ _tag: "Success", value: [] });
  await using screen = await render(
    <MarketingSetupHost>
      <section>Workspace home</section>
    </MarketingSetupHost>,
  );
  const back = screen.getByRole("button", { name: "Back", exact: true });
  await back.click();
  await screen.getByRole("button", { name: "Back to app" }).click();
  await expect.element(screen.getByText("Workspace home")).toBeVisible();
  window.dispatchEvent(new Event("amicited-run-setup"));
  await expect.element(back).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "Back to app" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByText("Workspace home")).toBeVisible();
  expect(state.requests.some((r) => r.label === "setup:write")).toBe(false);
});

it.each(["website", "AI apps"])(
  "cannot leave first-run setup without a default assistant, then continues to the %s step",
  async (next) => {
    using _fixture = setupWebsitePicker();
    const { cache } = await import("./marketingDomainStore");
    const { MarketingSetupHost } = await import("./marketingSetup");
    cache.clear();
    state.emptyDomains = next === "website";
    state.assistantReady = false;
    await using screen = await render(
      <MarketingSetupHost>
        <section>Workspace home</section>
      </MarketingSetupHost>,
    );
    const step = screen.getByRole("heading", { name: "Choose your AI assistant" });
    await expect.element(step).toBeVisible();
    expect(screen.getByRole("button", { name: /Back|Skip|later/ }).query()).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.element(step).toBeVisible();
    expect(screen.getByText("Workspace home").query()).toBeNull();
    await screen.getByRole("button", { name: "Use ChatGPT" }).click();
    await expect
      .element(
        screen.getByRole("heading", {
          name: next === "website" ? "What’s your website?" : "Connect your AI apps",
        }),
      )
      .toBeVisible();
  },
);

it("finds websites added to an empty workspace when onboarding regains focus", async () => {
  using _fixture = setupWebsitePicker();
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.workspaces = state.workspaces.filter(({ id }) => id === "test");
  state.loadWebsites = async () => ({ _tag: "Success", value: [] });
  await using screen = await render(<MarketingSetupHost />);
  const addWebsite = screen.getByRole("heading", { name: "What’s your website?" });
  await expect.element(addWebsite).toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: "Website", exact: true })).toBeEnabled();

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
  await expect.element(current.getByRole("heading")).toHaveTextContent("Acme · Free");
  await expect
    .element(current.getByRole("button", { name: ownWebsite.hostname, exact: true }))
    .toBeVisible();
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
  await expect
    .element(other.getByRole("button", { name: ownWebsite.hostname, exact: true }))
    .toBeVisible();
  await expect
    .element(current.getByRole("button", { name: ownWebsite.hostname, exact: true }))
    .toBeVisible();
  expect(load.mock.calls.map(([id]) => id)).toEqual([
    "test",
    "side",
    "third",
    "fourth",
    "fifth",
    "side",
  ]);
  expect(state.requests.filter((request) => request.label === "setup:prepare")).toEqual([]);
});

it("activates the chosen workspace before loading its websites", async () => {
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
  const workspaces = screen.getByRole("list");
  await expect.element(workspaces.getByRole("button").first()).toHaveAccessibleName(/Acme Free/);
  expect(state.requests.filter((request) => request.label === "setup:cloud-websites")).toEqual([]);
  await screen.getByRole("textbox", { name: "Search workspaces" }).fill("side");
  await expect.element(workspaces.getByRole("button", { name: /Acme/ })).not.toBeInTheDocument();
  let confirmSelection!: (accepted: boolean) => void;
  const selection = new Promise<boolean>((resolve) => {
    confirmSelection = resolve;
  });
  state.beforeWorkspaceSelect = vi.fn(async () => selection).mockResolvedValueOnce(false);
  const sideProject = workspaces.getByRole("button", { name: /Side project/ });
  await sideProject.click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Could not open this workspace. Please try again.");
  expect(state.currentWorkspaceId).toBe("test");
  expect(state.requests.filter((request) => request.label === "setup:cloud-websites")).toEqual([]);
  await sideProject.click();
  await expect.element(sideProject).toBeDisabled();
  expect(state.requests.filter((request) => request.label === "account:selectWorkspace")).toEqual([
    { label: "account:selectWorkspace", workspaceId: "side" },
    { label: "account:selectWorkspace", workspaceId: "side" },
  ]);
  expect(state.requests.filter((request) => request.label === "setup:cloud-websites")).toEqual([]);
  await act(() => confirmSelection(true));
  await expect.element(screen.getByText("Side project · Starter", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: otherWebsite.hostname, exact: true }))
    .toBeVisible();
  expect(state.requests.filter((request) => request.label === "setup:cloud-websites")).toEqual([
    { label: "setup:cloud-websites", workspaceId: "side" },
  ]);
  await screen.getByRole("button", { name: "Back", exact: true }).click();
  await expect.element(screen.getByRole("heading", { name: "Pick a workspace" })).toBeVisible();
});

it.each(["setup", "dropdown"] as const)(
  "keeps the %s workspace search stationary while scrolling loads the next page",
  async (mode) => {
    using _fixture = setupWebsitePicker();
    const { cache } = await import("./marketingDomainStore");
    const { MarketingSetupHost } = await import("./marketingSetup");
    cache.clear();
    const previousViewport = { width: window.innerWidth, height: window.innerHeight };
    await using viewport = new AsyncDisposableStack();
    viewport.defer(() => page.viewport(previousViewport.width, previousViewport.height));
    await page.viewport(1024, 640);
    const first = [
      { id: "test", name: "Acme", ownerEmail: "fresh@acme.example" },
      { id: "side", name: "Side project" },
      { id: "page-3", name: "Personal Workspace", ownerEmail: "first@personal.example" },
      { id: "page-4", name: "Personal Workspace", ownerEmail: "second@personal.example" },
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `page-${index + 5}`,
        name: `Paged workspace ${index + 5}`,
      })),
    ];
    state.workspaces[0] = {
      id: "side",
      name: "Side project",
      plan: "Starter",
      ownerEmail: "old@side.example",
      email: "viewer@side.example",
    };
    state.workspaces[1] = {
      id: "test",
      name: "Acme",
      plan: "Free",
      ownerEmail: "old@acme.example",
    };
    state.workspaces.push(...first.slice(2, 6).map((row) => ({ ...row, plan: "Free" })));
    const next = [
      { id: "personal-next", name: "Personal Workspace", ownerEmail: "third@personal.example" },
      { id: "follow-up", name: "Workspace on next page" },
    ];
    const search = vi.fn(
      async (_query: string, cursor?: string): Promise<WorkspaceSearchReply> => ({
        _tag: "Success",
        value: cursor ? { workspaces: next } : { workspaces: first, nextCursor: "next" },
      }),
    );
    state.workspacePage = search;
    await using screen = await render(
      mode === "setup" ? <MarketingSetupHost /> : <NewDomainDialog open onOpenChange={() => {}} />,
    );
    if (mode === "dropdown")
      await screen.getByRole("combobox", { name: "Workspace", exact: true }).click();
    const field = page.getByRole(mode === "setup" ? "textbox" : "combobox", {
      name: "Search workspaces",
    });
    const row = (name: RegExp) => page.getByRole(mode === "setup" ? "button" : "option", { name });
    await expect.element(field).toBeVisible();
    await expect.element(row(/Acme.*fresh@acme.example.*Free/)).toBeVisible();
    await expect.element(row(/Personal Workspace.*first@personal.example/)).toBeInTheDocument();
    await expect.element(row(/Personal Workspace.*second@personal.example/)).toBeInTheDocument();
    await expect.element(row(/Side project.*Starter/)).toBeInTheDocument();
    await expect.element(page.getByText(/old@|viewer@/)).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Show more workspaces" })).toBeVisible();
    expect(search.mock.calls).toEqual([["", undefined]]);
    const top = field.element().getBoundingClientRect().top;
    const body = field.element().closest('[data-am="am-setup"]');
    row(/Paged workspace 10/)
      .element()
      .scrollIntoView({ block: "nearest" });
    await expect.element(row(/Workspace on next page/)).toBeInTheDocument();
    await expect.element(row(/Personal Workspace.*third@personal.example/)).toBeInTheDocument();
    if (mode === "setup") expect(body?.scrollTop).toBe(0);
    expect(search.mock.calls).toEqual([
      ["", undefined],
      ["", "next"],
    ]);
    expect(field.element().getBoundingClientRect().top).toBeCloseTo(top);
  },
);

it("keeps workspace pagination manual after an error and stops at a repeated cursor", async () => {
  using _fixture = setupWebsitePicker();
  const first = Array.from({ length: 10 }, (_, index) => ({
    id: `page-${index}`,
    name: `Workspace result ${index}`,
  }));
  const search = vi.fn(async (_query: string, cursor?: string): Promise<WorkspaceSearchReply> =>
    cursor
      ? { _tag: "Failure" }
      : { _tag: "Success", value: { workspaces: first, nextCursor: "next" } },
  );
  state.workspacePage = search;
  await using screen = await render(<NewDomainDialog open onOpenChange={() => {}} />);
  await screen.getByRole("combobox", { name: "Workspace", exact: true }).click();
  await page.getByRole("button", { name: "Show more workspaces" }).click();
  await expect
    .element(page.getByRole("alert").getByText("Couldn’t load more workspaces."))
    .toBeVisible();
  expect(search.mock.calls).toEqual([
    ["", undefined],
    ["", "next"],
  ]);
  search.mockImplementationOnce(async () => ({
    _tag: "Success",
    value: {
      workspaces: [{ id: "manual", name: "Workspace loaded on retry" }],
      nextCursor: "next",
    },
  }));
  await page.getByRole("button", { name: "Show more workspaces" }).click();
  await expect
    .element(page.getByRole("option", { name: "Workspace loaded on retry" }))
    .toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Show more workspaces" }))
    .not.toBeInTheDocument();
  expect(search.mock.calls).toEqual([
    ["", undefined],
    ["", "next"],
    ["", "next"],
  ]);
});

it("discards a workspace page that resolves after the search changes", async () => {
  using _fixture = setupWebsitePicker();
  let resolveStale!: (reply: WorkspaceSearchReply) => void;
  const stale = new Promise<WorkspaceSearchReply>((resolve) => {
    resolveStale = resolve;
  });
  const first = Array.from({ length: 10 }, (_, index) => ({
    id: `page-${index}`,
    name: `Workspace result ${index}`,
  }));
  const search = vi.fn(async (query: string, cursor?: string): Promise<WorkspaceSearchReply> => {
    if (cursor) return stale;
    return {
      _tag: "Success",
      value:
        query === "new term"
          ? { workspaces: [{ id: "new", name: "New search workspace" }] }
          : { workspaces: first, nextCursor: "next" },
    };
  });
  state.workspacePage = search;
  await using screen = await render(<NewDomainDialog open onOpenChange={() => {}} />);
  await screen.getByRole("combobox", { name: "Workspace", exact: true }).click();
  await page.getByRole("button", { name: "Show more workspaces" }).click();
  await vi.waitFor(() => expect(search).toHaveBeenLastCalledWith("", "next"));
  await page.getByRole("combobox", { name: "Search workspaces" }).fill("new term");
  await expect.element(page.getByRole("option", { name: "New search workspace" })).toBeVisible();
  await act(() =>
    resolveStale({
      _tag: "Success",
      value: { workspaces: [{ id: "old", name: "Old search workspace" }] },
    }),
  );
  await expect
    .element(page.getByRole("option", { name: "Old search workspace" }))
    .not.toBeInTheDocument();
  expect(search.mock.calls).toEqual([
    ["", undefined],
    ["", "next"],
    ["new term", undefined],
  ]);
});

it("selects a domain row once by keyboard and leaves disabled rows inactive", async () => {
  const { WebsiteGroup } = await import("./amicited/SetupWebsitePicker");
  const onPick = vi.fn();
  const group = (pickDisabled: boolean) => (
    <WebsiteGroup
      workspace={{
        id: "test",
        name: "Acme",
        plan: "Free",
        email: "viewer@example.com",
        userName: "Viewer",
        access: "free",
        sessionEnded: false,
        attentionCount: 0,
        websites: [],
      }}
      result={{
        state: "loaded",
        websites: [{ ...ownWebsite, brand: "Acme Brand" }],
        total: 1,
        term: "",
      }}
      grouped={false}
      pickDisabled={pickDisabled}
      onPick={onPick}
      onRetry={() => {}}
      onLoadMore={() => {}}
    />
  );
  await using screen = await render(group(true));
  const row = screen.getByRole("button", { name: `Acme Brand ${ownWebsite.hostname}` });
  await expect.element(row).toBeDisabled();
  const button = row.element();
  if (!(button instanceof HTMLButtonElement)) throw new Error("Expected a native domain button");
  button.click();
  expect(onPick).not.toHaveBeenCalled();
  await screen.rerender(group(false));
  await expect.element(row).toBeEnabled();
  row.element().focus();
  await userEvent.keyboard("{Enter}");
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ ...ownWebsite, brand: "Acme Brand" });
  await expect
    .element(screen.getByRole("button", { name: "Pick", exact: true }))
    .not.toBeInTheDocument();
});

function WorkspaceDestination() {
  const location = useLocation();
  const [firstPath] = useState(location.pathname);
  return <div data-testid="destination">{firstPath}</div>;
}

it.each([false, true])(
  "imports a website and loads its prompts (connect folder: %s)",
  async (connectFolder) => {
    using _fixture = setupWebsitePicker();
    const { cache } = await import("./marketingDomainStore");
    const { MarketingSetupHost } = await import("./marketingSetup");
    cache.clear();
    state.loadWebsites = async (id) => ({
      _tag: "Success",
      value: id === "side" ? [otherWebsite] : [],
    });
    state.cloudPrompts = ["Which products should I compare?", "Another question?"];
    state.detectedCms = "webflow";
    await using screen = await render(
      <MarketingSetupHost>
        <WorkspaceDestination />
      </MarketingSetupHost>,
      { router: "/home" },
    );
    const websiteRow = screen.getByRole("button", { name: otherWebsite.hostname, exact: true });
    await websiteRow.getByText(otherWebsite.hostname, { exact: true }).click();
    await expect.element(screen.getByText("Side project", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Webflow", { exact: true })).toBeVisible();
    if (connectFolder) {
      await screen.getByRole("button", { name: /^Choose folder/ }).click();
      await expect.element(screen.getByText("/fixture/site", { exact: true })).toBeVisible();
      await expect.element(screen.getByText("Webflow", { exact: true })).toBeVisible();
    }
    state.detectedCms = "unknown";
    await screen.getByRole("button", { name: "Continue", exact: true }).click();
    await expect
      .element(screen.getByRole("heading", { name: "Review your prompts" }))
      .toBeVisible();
    expect(
      state.requests.filter(({ label }) => ["domains:configure", "setup:prepare"].includes(label)),
    ).toEqual([
      {
        label: "domains:configure",
        website: "northwind.example",
        workspaceId: "side",
        mode: "cloud",
        domainId: "side-domain",
        brand: "Northwind",
        cms: "webflow",
        siteFiles: connectFolder ? "/fixture/site" : null,
      },
      { label: "setup:prepare", projectId: "created-domain" },
    ]);
    await screen.getByRole("checkbox", { name: "Track Another question?" }).click();
    await screen.getByRole("button", { name: "Start checks and audit" }).click();
    await expect.element(page.getByText(/one-time cloud check/)).toBeVisible();
    expect(state.requests.some(({ label }) => label === "setup:audit")).toBe(true);
    await expect.element(page.getByText(/from Slovakia/)).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "View results in AmICited" }))
      .toHaveAttribute(
        "href",
        "https://app.flowhunt.io/amicited/dashboard?ws=side&domainId=side-domain",
      );
    await expect.element(screen.getByRole("region", { name: "AI apps" })).not.toBeInTheDocument();
    const setup = page.getByRole("button", { name: "Set up free monitoring" });
    if (!connectFolder) {
      await page.getByRole("button", { name: "Maybe later" }).click();
      await expect.element(setup).not.toBeInTheDocument();
      await expect.element(screen.getByTestId("destination")).toHaveTextContent("/home");
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect.element(setup).toBeVisible();
      await page.getByRole("button", { name: "Maybe later" }).click();
    } else {
      await setup.click();
      await screen.getByRole("button", { name: "Continue", exact: true }).click();
      await expect
        .element(screen.getByRole("list", { name: "Excluded cloud prompts" }))
        .toHaveTextContent("Which products should I compare?");
      await screen.getByRole("button", { name: "Run first check" }).click();
      await expect
        .element(screen.getByTestId("destination"))
        .toHaveTextContent("/local/first-check");
      await expect.element(page.getByText(/one-time cloud check/)).not.toBeInTheDocument();
    }
    await expect.element(page.getByText("2 of 3")).toBeVisible();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect.element(page.getByText("3 of 3")).toBeVisible();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    expect(state.requests.filter((r) => r.label === "setup:start")).toHaveLength(1);
  },
);

it("offers to use an existing website in another workspace and keeps the add form when dismissed", async () => {
  using _fixture = setupWebsitePicker();
  const { cache } = await import("./marketingDomainStore");
  const { MarketingSetupHost } = await import("./marketingSetup");
  cache.clear();
  state.workspaces[1] = { id: "test", name: "Acme", plan: "Agency" };
  state.loadWebsites = async (id) => ({
    _tag: "Success",
    value: id === "side" ? [otherWebsite] : [],
  });
  await using screen = await render(<MarketingSetupHost />);
  await expect
    .element(screen.getByRole("button", { name: otherWebsite.hostname, exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Add a new website" }).click();
  await expect
    .element(screen.getByRole("option", { name: "Add a local-only domain" }))
    .not.toBeInTheDocument();
  const website = screen.getByLabelText("Website", { exact: true });
  await website.fill("https://www.northwind.example/about");
  await expect
    .element(screen.getByText("northwind.example is already in Side project."))
    .toBeVisible();
  await screen.getByRole("button", { name: "or add it here too" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Use it", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(website).toHaveValue("https://www.northwind.example/about");
  await website.fill("northwind.example");
  await screen.getByRole("button", { name: "Use it", exact: true }).click();
  await screen.getByRole("button", { name: "Continue", exact: true }).click();
  await expect.element(screen.getByRole("heading", { name: "Review your prompts" })).toBeVisible();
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
        .element(workspace.getByRole("button", { name: ownWebsite.hostname, exact: true }))
        .toBeVisible();
    } else {
      await expect.element(workspace.getByRole("alert")).toBeVisible();
    }
    await expect
      .element(screen.getByRole("button", { name: "Add a new website" }))
      .not.toBeInTheDocument();
  },
);

it("links an existing cloud domain when the default workspace has reached its limit", async () => {
  using _fixture = setupWebsitePicker();
  state.workspaces[1] = { id: "test", name: "Acme", plan: "Trial" };
  state.loadWebsites = async () => ({
    _tag: "Success",
    value: [{ ...ownWebsite, brand: "Acme Cloud" }],
  });
  await using screen = await render(<NewDomainDialog open onOpenChange={() => {}} />);
  await expect
    .element(screen.getByRole("combobox", { name: "Workspace", exact: true }))
    .toHaveTextContent("Acme");
  await expect.element(screen.getByText(/plan has no room/)).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "New domain", exact: true }))
    .toBeDisabled();
  await expect
    .element(screen.getByRole("button", { name: "Create domain", exact: true }))
    .toBeDisabled();
  await screen.getByRole("button", { name: /Acme Cloud/ }).click();
  await expect
    .element(screen.getByRole("button", { name: /Acme Cloud/ }))
    .toHaveAttribute("aria-pressed", "true");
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

it("adds a new domain to the workspace picked in the form", async () => {
  using _fixture = setupWebsitePicker();
  state.loadWebsites = async (id) => ({
    _tag: "Success",
    value: id === "test" ? [ownWebsite] : [],
  });
  await using screen = await render(<NewDomainDialog open onOpenChange={() => {}} />);
  await expect.element(screen.getByText(/plan has no room/)).toBeVisible();
  await screen.getByRole("combobox", { name: "Workspace", exact: true }).click();
  await page.getByRole("combobox", { name: "Search workspaces" }).fill("side");
  await expect.element(page.getByRole("option", { name: /Acme/ })).not.toBeInTheDocument();
  await page.getByRole("option", { name: /Side project/ }).click();
  await expect.element(screen.getByText(/plan has no room/)).not.toBeInTheDocument();
  await screen.getByLabelText("Website", { exact: true }).fill("northwind.example");
  await screen.getByRole("button", { name: "Create domain", exact: true }).click();
  await vi.waitFor(() =>
    expect(state.requests).toContainEqual(
      expect.objectContaining({
        label: "domains:configure",
        mode: "cloud",
        workspaceId: "side",
        website: "northwind.example",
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
  await expect.element(screen.getByLabelText("Folder path")).toHaveValue("/old/site");
  await screen.getByRole("button", { name: /^Change folder/ }).click();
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
      cms: "git",
      siteFiles: "/fixture/site",
    }),
  );
});

it("picks an existing domain first and adds a new one only on request", async () => {
  using _fixture = setupWebsitePicker();
  state.emptyDomains = false;
  state.workspaces[1] = { id: "test", name: "Acme", plan: "Agency" };
  const names = [
    "a",
    "northwind",
    "c",
    ...Array.from({ length: 17 }, (_, i) => `site${i}`),
    "last",
  ];
  state.loadWebsites = async () => ({
    _tag: "Success",
    value: names.map((name) => ({
      workspaceId: "test",
      hostname: `${name}.example`,
      domainId: `${name}-domain`,
    })),
  });
  await using screen = await render(<NewDomainDialog open onOpenChange={() => {}} />);
  const domains = screen.getByRole("group", { name: "Domain", exact: true });
  await expect.element(domains.getByText("Added", { exact: true })).toBeVisible();
  await expect
    .element(domains.getByRole("button", { name: /^a\.example/ }))
    .not.toBeInTheDocument();
  await expect.element(domains.getByText("last.example")).not.toBeInTheDocument();
  const rows = domains.getByText("site6.example").element().closest(".am-domain-rows")!;
  rows.scrollTop = rows.scrollHeight;
  await expect.element(domains.getByText("site16.example")).toBeInTheDocument();
  await expect.element(domains.getByText("last.example")).not.toBeInTheDocument();
  const next = state.loadWebsites;
  let finishPage!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishPage = resolve;
  });
  const loadPage = vi.fn(async () => {
    await pending;
    return { _tag: "Failure" as const };
  });
  state.loadWebsites = loadPage;
  rows.scrollTop = rows.scrollHeight;
  const loading = domains.getByRole("status", { name: "Loading more domains" });
  await expect.element(loading).toBeVisible();
  expect(loadPage).toHaveBeenCalledTimes(1);
  finishPage();
  const retry = domains.getByRole("button", { name: "Retry" });
  await expect.element(retry).toBeVisible();
  state.loadWebsites = next;
  await retry.click();
  await expect.element(domains.getByText("last.example")).toBeInTheDocument();
  rows.scrollTop = rows.scrollHeight;
  await expect.element(loading).not.toBeInTheDocument();
  await screen.getByRole("textbox", { name: "Search domains" }).fill("north");
  await expect.element(domains.getByRole("button", { name: /c\.example/ })).not.toBeInTheDocument();
  await domains.getByRole("button", { name: /northwind\.example/ }).click();
  await expect
    .element(screen.getByRole("button", { name: "Use domain", exact: true }))
    .toBeEnabled();
  expect(screen.getByRole("textbox", { name: "Website", exact: true }).query()).toBeNull();
  await screen.getByRole("button", { name: "New domain", exact: true }).click();
  await screen.getByRole("textbox", { name: "Website", exact: true }).fill("fresh.example");
  await screen.getByRole("button", { name: "Create domain", exact: true }).click();
  await vi.waitFor(() =>
    expect(state.requests).toContainEqual(
      expect.objectContaining({ label: "domains:configure", website: "fresh.example" }),
    ),
  );
  expect(state.requests.find((r) => r.label === "domains:configure")?.domainId).toBeUndefined();
});
