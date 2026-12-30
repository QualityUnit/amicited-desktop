import { expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import type { ConnectionVerification } from "@amicited/cloud-client/connectionsRpc";
import { engineConnection, type TrackingEngine } from "@amicited/cloud-client/tracking";
import { render } from "../../test/render";
import { AiAppsWorkbench } from "./AiAppsWorkbench";

const environmentId = EnvironmentId.make("fixture");
const state = vi.hoisted(() => ({
  verifications: {} as Partial<Record<string, ConnectionVerification>>,
  verify: (async () => {}) as (...args: unknown[]) => Promise<void>,
  stopVerify: (async () => {}) as (...args: unknown[]) => Promise<void>,
}));
const sites = ["chatgpt", "perplexity", "claude", "google"] as const;
const connections = (status: "connected" | "signed_out" = "connected") => ({
  snapshot: {
    connections: sites.map((id) => {
      const verifications = Object.fromEntries(
        Object.entries(state.verifications).filter(
          ([engine]) => engineConnection(engine as TrackingEngine) === id,
        ),
      );
      return {
        id,
        status,
        lastChecked: null,
        lastUsed: null,
        usedBy: [],
        signingIn: false,
        // A Connect tab on the row is the sign-in's, never a check's.
        ...(id === "chatgpt" ? { tabId: "connect-tab", threadId: "amicited-connections" } : {}),
        ...(Object.keys(verifications).length ? { verifications } : {}),
      };
    }),
    requests: [],
    usage: null,
  },
  environmentId,
  allowed: true,
  loaded: true,
  canVerify: true,
  act: async () => {},
  chooseBrowser: async () => {},
  verify: state.verify,
  stopVerify: state.stopVerify,
});
vi.mock("./amicitedConnections", () => ({
  ConnectionBrowserPage: () => <div data-testid="live-page" />,
  useConnections: () => connections(),
}));
vi.mock("./amicitedAccount", () => ({
  useAmicitedAccount: () => ({ account: { state: "signed_in" } }),
}));
vi.mock("../components/preview/usePreviewSession", () => ({ usePreviewSession: () => {} }));
function setup(
  verifications: Partial<Record<TrackingEngine, Partial<ConnectionVerification>>> = {},
  tab = false,
) {
  localStorage.removeItem("amicited.ai-apps-skipped");
  state.verifications = Object.fromEntries(
    Object.entries(verifications).map(([engine, v]) => [
      engine,
      {
        status: "running" as const,
        prompt: "Which CRM is best?",
        startedAt: "2026-11-29T10:00:00.000Z",
        ...(tab ? { tabId: `tab-${engine}`, threadId: "amicited-ai-apps" } : {}),
        ...v,
      },
    ]),
  );
  state.verify = vi.fn().mockResolvedValue(undefined);
  state.stopVerify = vi.fn().mockResolvedValue(undefined);
}

// Every check sends the same built-in prompt; the user never sees or edits it.
const verifyCall = (engine: TrackingEngine) => ({
  engine,
  prompt: "What should a small team look for in a project management tool?",
  threadId: "amicited-ai-apps",
  projectId: "project",
});
const cases: {
  name: string;
  engine?: TrackingEngine;
  verification?: Partial<ConnectionVerification>;
  tab?: boolean;
  buttons: string[];
  click: string;
  sends: ["verify", ReturnType<typeof verifyCall>] | ["stopVerify", TrackingEngine];
}[] = [
  {
    name: "not connected",
    buttons: ["Skip", "Verify"],
    click: "Verify",
    sends: ["verify", verifyCall("chatgpt")],
  },
  {
    name: "running",
    verification: { status: "running", step: "ask" },
    tab: true,
    buttons: ["Stop"],
    click: "Stop",
    sends: ["stopVerify", "chatgpt"],
  },
  {
    name: "needs sign-in with its tab open",
    verification: { status: "needs_user", step: "ask", reason: "sign_in", issueId: "issue" },
    tab: true,
    buttons: ["Skip", "Continue"],
    click: "Continue",
    sends: ["verify", verifyCall("chatgpt")],
  },
  {
    name: "needs the user after a restart closed its tab",
    verification: { status: "needs_user", step: "ask", reason: "captcha" },
    buttons: ["Skip", "Retry"],
    click: "Retry",
    sends: ["verify", verifyCall("chatgpt")],
  },
  {
    name: "failed",
    verification: { status: "failed", step: "read", reason: "failed" },
    tab: true,
    buttons: ["Skip", "Retry"],
    click: "Skip",
    sends: ["stopVerify", "chatgpt"],
  },
  {
    // Each Google app is its own check, though all three share the Google sign-in.
    name: "a Google app needs a CAPTCHA",
    engine: "google_overviews",
    verification: { status: "needs_user", step: "open", reason: "captcha" },
    tab: true,
    buttons: ["Skip", "Continue"],
    click: "Continue",
    sends: ["verify", verifyCall("google_overviews")],
  },
  {
    // A pass moves the flow on: the actions are the next app's.
    name: "passed",
    verification: {
      status: "passed",
      answerPreview: "Look for simple boards.",
      finishedAt: "2026-11-29T10:01:00.000Z",
    },
    buttons: ["Finish", "Skip", "Verify"],
    click: "Verify",
    sends: ["verify", verifyCall("perplexity")],
  },
];

it.each(cases)("offers the right actions when $name", async (row) => {
  setup(row.verification ? { [row.engine ?? "chatgpt"]: row.verification } : {}, row.tab);
  await using screen = await render(
    <AiAppsWorkbench
      environmentId={environmentId}
      connections={connections()}
      projectId="project"
    />,
  );
  const names = ["Finish", "Skip", "Verify", "Stop", "Continue", "Retry", "Re-verify"];
  for (const name of names) {
    const button = screen.getByRole("button", { name, exact: true });
    if (row.buttons.includes(name)) await expect.element(button).toBeVisible();
    else await expect.element(button).not.toBeInTheDocument();
  }
  // The browser shows only while the check has a tab, and the prompt is never shown.
  const live = screen.getByTestId("live-page");
  if (row.tab) await expect.element(live).toBeInTheDocument();
  else await expect.element(live).not.toBeInTheDocument();
  await expect.element(screen.getByText(verifyCall("chatgpt").prompt)).not.toBeInTheDocument();
  await screen.getByRole("button", { name: row.click, exact: true }).click();
  const [command, ...args] = row.sends;
  await vi.waitFor(() => expect(state[command]).toHaveBeenCalledWith(...args));
});

it("steps through the apps, and Finish skips the rest", async () => {
  setup({
    chatgpt: { status: "passed", answerPreview: "Boards.", finishedAt: "2026-11-29T10:01:00.000Z" },
  });
  await using screen = await render(
    <AiAppsWorkbench
      environmentId={environmentId}
      connections={connections()}
      projectId="project"
    />,
  );
  const apps = screen.getByRole("list", { name: "AI apps" });
  const step = (name: string) => apps.getByRole("button", { name, exact: false });
  await expect.element(step("ChatGPT").getByText("Connected")).toBeVisible();
  await screen.rerender(
    <AiAppsWorkbench
      environmentId={environmentId}
      connections={connections("signed_out")}
      projectId="project"
    />,
  );
  await expect.element(step("ChatGPT").getByText("Signed out")).toBeVisible();
  await expect.element(step("ChatGPT").getByText("Check passed")).toBeVisible();
  await expect.element(step("ChatGPT").getByText("Connected")).not.toBeInTheDocument();
  // ChatGPT passed, so the flow is on Perplexity.
  await expect.element(step("Perplexity")).toHaveAttribute("aria-current", "step");
  await screen.getByRole("button", { name: "Skip", exact: true }).click();
  await expect.element(step("Perplexity").getByText("Skipped")).toBeVisible();
  await expect.element(step("Gemini")).toHaveAttribute("aria-current", "step");
  // Finish skips whatever is left.
  await screen.getByRole("button", { name: "Finish", exact: true }).click();
  await expect.element(step("Claude").getByText("Skipped")).toBeVisible();
  // A skipped app can still be picked and verified later.
  await step("Perplexity").click();
  await screen.getByRole("button", { name: "Verify", exact: true }).click();
  await vi.waitFor(() => expect(state.verify).toHaveBeenCalledWith(verifyCall("perplexity")));
  setup(
    {
      chatgpt: { status: "needs_user", reason: "captcha" },
      perplexity: {
        status: "needs_user",
        reason: "sign_in",
        startedAt: "2026-11-29T10:02:00.000Z",
      },
    },
    true,
  );
  await screen.rerender(
    <AiAppsWorkbench
      environmentId={environmentId}
      connections={connections()}
      projectId="project"
    />,
  );
  await expect.element(screen.getByRole("region", { name: "Perplexity browser" })).toBeVisible();
});
