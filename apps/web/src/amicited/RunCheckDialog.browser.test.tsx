import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import * as Cause from "effect/Cause";
import { EnvironmentId } from "@t3tools/contracts";
import type { TrackingAnswer, TrackingRun } from "@amicited/cloud-client/tracking";
// Dialog buttons are reachable only with the dialog styled above the inert backdrop.
import "~/index.css";
import { render } from "../../test/render";
import { RunCheckButton } from "./RunCheckDialog";

const environmentId = EnvironmentId.make("fixture");
const domain = {
  projectId: "project",
  hostname: "northwind.io",
  brand: "Northwind",
  connectionRef: "connection",
};
const state = vi.hoisted(() => ({
  runs: [] as unknown[],
  connector: false,
  connect: vi.fn(),
  listeners: new Set<() => void>(),
  run: (async () => ({})) as (...args: unknown[]) => Promise<unknown>,
  reportIssue: (async () => ({})) as (...args: unknown[]) => Promise<unknown>,
}));
const setRuns = (runs: TrackingRun[]) => {
  state.runs = runs;
  for (const listener of state.listeners) listener();
};
vi.mock("./amicitedTracking", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  };
  return {
    useTracking: () => ({
      snapshot: {
        configs: [
          {
            projectId: "project",
            country: "CZ",
            time: "09:00",
            engines: ["chatgpt", "perplexity"],
            prompts: [
              { id: "p1", text: "Best CRM for small teams", enabled: true, created: "" },
              { id: "p2", text: "Cheapest help desk", enabled: true, created: "" },
            ],
          },
        ],
        runs: useSyncExternalStore(subscribe, () => state.runs),
      },
      canRun: true,
      run: state.run,
    }),
  };
});
vi.mock("./amicitedConnections", () => ({
  ConnectionBrowserPage: () => <div data-testid="live-page" />,
  useConnections: () => ({
    allowed: true,
    act: state.connect,
    snapshot: { connections: [], browser: state.connector ? { use: "connector" } : undefined },
  }),
}));
vi.mock("../components/preview/usePreviewSession", () => ({ usePreviewSession: () => {} }));
vi.mock("../previewStateStore", async (original) => ({
  ...(await original<typeof import("../previewStateStore")>()),
  useThreadPreviewState: () => ({ sessions: { tab: { tabId: "tab" } } }),
}));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => state.reportIssue }));
vi.mock("@effect/atom-react", async (original) => ({
  ...(await original<typeof import("@effect/atom-react")>()),
  useAtomValue: () => true,
}));

function setup(runs: TrackingRun[] = [], connector = false) {
  state.runs = runs;
  state.connector = connector;
  state.connect.mockReset();
  state.listeners = new Set();
  state.run = vi.fn(async (...args: unknown[]) => {
    const input = (args[0] as { input: { stop?: boolean } }).input;
    return { _tag: "Success", value: input.stop ? "run" : (runs[0]?.id ?? "run") };
  });
  state.reportIssue = vi.fn().mockResolvedValue({ _tag: "Success", value: "issue" });
}

const answer = (
  promptId: string,
  engine: "chatgpt" | "perplexity",
  extra: Partial<TrackingAnswer> = {},
): TrackingAnswer => ({
  prompt: promptId === "p1" ? "Best CRM for small teams" : "Cheapest help desk",
  promptId,
  engine,
  status: "answered",
  mentioned: true,
  position: null,
  competitorsMentioned: [],
  ...extra,
});
const run = (extra: Partial<TrackingRun>): TrackingRun => ({
  id: "run",
  projectId: "project",
  day: "2026-11-29",
  status: "running",
  watched: true,
  total: 4,
  answers: [],
  ...extra,
});
const ask = (step: "open" | "ask" | "read") =>
  run({
    answers: [answer("p1", "chatgpt", { position: 2 })],
    current: { promptId: "p2", engine: "chatgpt", step, startedAt: "2026-11-29T09:00:00.000Z" },
  });
const all = [
  answer("p1", "chatgpt", { position: 2 }),
  answer("p1", "perplexity"),
  answer("p2", "chatgpt", { mentioned: false }),
  answer("p2", "perplexity", {
    status: "needs_sign_in",
    mentioned: false,
    reason: "Perplexity asked to sign in.",
  }),
];

const dialogButtons = ["File an issue", "Report on GitHub", "Stop check", "View results", "Hide"];
const cases: {
  name: string;
  runs: TrackingRun[];
  connector?: boolean;
  label: string;
  /** Whether pressing the button asks the server to start a check. */
  starts: boolean;
  shows: string[];
  steps?: string[];
  live: boolean;
  buttons: string[];
}[] = [
  {
    name: "idle",
    runs: [],
    label: "Run and watch",
    starts: true,
    shows: ["Checking northwind.io", "0 of 0", "None yet"],
    live: false,
    buttons: ["Hide"],
  },
  ...(["open", "ask", "read"] as const).map((step, index) => ({
    name: `running at ${step}`,
    runs: [ask(step)],
    label: "Checking 1 of 4",
    starts: false,
    shows: ["Checking northwind.io", "1 of 4", "Cheapest help desk", "#2"],
    steps: ["open", "ask", "read"].map((_, i) =>
      i < index ? "done" : i === index ? "current" : "pending",
    ),
    live: true,
    buttons: ["Stop check", "Hide"],
  })),
  {
    name: "running between asks",
    runs: [run({ answers: all.slice(0, 2) })],
    label: "Checking 2 of 4",
    starts: false,
    shows: ["Next ask", "2 of 4", "Named", "#2"],
    steps: ["pending", "pending", "pending"],
    live: true,
    buttons: ["Stop check", "Hide"],
  },
  {
    name: "running after its last ask",
    runs: [run({ answers: all })],
    label: "Checking 4 of 4",
    starts: false,
    shows: ["Finishing", "4 of 4"],
    steps: ["pending", "pending", "pending"],
    live: true,
    buttons: ["Stop check", "Hide"],
  },
  {
    name: "running in the background",
    runs: [{ ...ask("read"), watched: false, answers: [all[0]!, all[3]!] }],
    label: "Checking 2 of 4",
    starts: false,
    shows: ["Running in the background", "Sign in to Perplexity", "#2"],
    steps: ["done", "done", "current"],
    live: false,
    buttons: ["Stop check", "Hide"],
  },
  {
    name: "finished ok",
    runs: [
      run({
        status: "complete",
        outcome: "ok",
        total: 2,
        answers: all.slice(0, 2),
      }),
    ],
    label: "Run and watch",
    starts: true,
    shows: ["Checked northwind.io", "2 of 2 answered", "Already checked today"],
    live: false,
    buttons: ["File an issue", "View results", "Hide"],
  },
  {
    name: "finished partial with failures",
    runs: [run({ status: "complete", outcome: "partial", answers: all })],
    label: "Run and watch",
    starts: true,
    shows: [
      "3 of 4 answered",
      "Needs attention",
      "Sign in to Perplexity",
      "Signed out",
      "Perplexity asked to sign in.",
      "Not named",
      "#2",
    ],
    live: false,
    buttons: ["View results", "Hide"],
  },
  {
    name: "ChatGPT needs sign-in before the first answer",
    runs: [
      run({
        status: "complete",
        outcome: "failed",
        total: 1,
        answers: [answer("p1", "chatgpt", { status: "needs_sign_in" })],
      }),
    ],
    label: "Run and watch",
    starts: true,
    shows: ["0 of 1 answered", "Sign in to ChatGPT"],
    live: false,
    buttons: ["Hide"],
  },
  {
    name: "stopped",
    runs: [run({ status: "stopped", answers: all.slice(0, 1) })],
    label: "Run and watch",
    starts: true,
    shows: ["1 of 4 answered", "Stopped"],
    live: false,
    buttons: ["File an issue", "View results", "Hide"],
  },
  {
    name: "interrupted",
    runs: [run({ status: "interrupted", answers: all.slice(0, 1) })],
    label: "Run and watch",
    starts: true,
    shows: ["1 of 4 answered", "Stopped"],
    live: false,
    buttons: ["File an issue", "Report on GitHub", "View results", "Hide"],
  },
  {
    name: "running in the Connector browser",
    runs: [ask("ask")],
    connector: true,
    label: "Checking 1 of 4",
    starts: false,
    shows: ["Watch the check in the browser connected through AmICited Connector."],
    live: false,
    buttons: ["Stop check", "Hide"],
  },
];

it.each(cases)("shows the check when $name", async (row) => {
  setup(row.runs, row.connector);
  await using screen = await render(
    <RunCheckButton environmentId={environmentId} domain={domain} onViewResults={() => {}} />,
  );
  await screen.getByRole("button", { name: row.label, exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const text of row.shows) await expect.element(dialog.getByText(text)).toBeVisible();
  if (row.steps) {
    const steps = dialog.getByRole("list", { name: "Steps" }).getByRole("listitem");
    await expect.poll(() => steps.elements().map((e) => e.dataset.state)).toEqual(row.steps);
  }
  // The live page mounts once the dialog has settled, so wait for it before asserting absence.
  const live = dialog.getByTestId("live-page");
  if (row.live) await expect.element(live).toBeInTheDocument();
  else await expect.element(live).not.toBeInTheDocument();
  for (const name of dialogButtons) {
    const button = dialog.getByRole("button", { name, exact: true });
    if (row.buttons.includes(name)) await expect.element(button).toBeVisible();
    else await expect.element(button).not.toBeInTheDocument();
  }
  if (row.runs[0]?.status === "complete") {
    await expect
      .element(dialog.getByRole("region", { name: "Live check browser" }))
      .not.toBeInTheDocument();
  }
  if (row.starts)
    expect(state.run).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { projectId: "project", watch: true },
    });
  else expect(state.run).not.toHaveBeenCalled();
  if (
    row.runs[0]?.status === "running" &&
    row.runs[0].answers.some((a) => a.status === "needs_sign_in")
  ) {
    await dialog.getByRole("button", { name: "Sign in to Perplexity" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(state.connect).toHaveBeenCalledExactlyOnceWith("connect", "perplexity");
    expect(state.run).not.toHaveBeenCalled();
  }
});

it("starts once, keeps running when hidden, and a second button only reopens it", async () => {
  setup();
  state.run = vi.fn(async () => {
    setRuns([run({ id: "run-1" })]);
    return { _tag: "Success", value: "run-1" };
  });
  await using screen = await render(
    <>
      <RunCheckButton environmentId={environmentId} domain={domain} onViewResults={() => {}} />
      <RunCheckButton
        environmentId={environmentId}
        domain={domain}
        idleLabel="Run first check"
        onViewResults={() => {}}
      />
    </>,
  );
  await screen.getByRole("button", { name: "Run and watch" }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Next ask")).toBeVisible();
  await dialog.getByRole("button", { name: "Hide" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  const checking = screen.getByRole("button", { name: "Checking 0 of 4" });
  await expect.poll(() => checking.elements().length).toBe(2);
  await checking.nth(1).click();
  await expect.element(dialog.getByText("Checking northwind.io")).toBeVisible();
  expect(state.run).toHaveBeenCalledOnce();
});

it("stops the check", async () => {
  setup([ask("ask")]);
  await using screen = await render(
    <RunCheckButton environmentId={environmentId} domain={domain} onViewResults={() => {}} />,
  );
  await screen.getByRole("button", { name: "Checking 1 of 4" }).click();
  await page.getByRole("button", { name: "Stop check" }).click();
  await vi.waitFor(() =>
    expect(state.run).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { projectId: "project", stop: true },
    }),
  );
});

it("files one issue per run, also after the run ended, and shows a failure", async () => {
  setup([run({ status: "stopped", answers: all.slice(0, 1) })]);
  let resolve = (_: unknown) => {};
  state.reportIssue = vi
    .fn()
    .mockResolvedValueOnce({ _tag: "Failure", cause: Cause.fail(new Error("Check not found.")) })
    .mockReturnValueOnce(new Promise((r) => (resolve = r)));
  await using screen = await render(
    <RunCheckButton environmentId={environmentId} domain={domain} onViewResults={() => {}} />,
  );
  await screen.getByRole("button", { name: "Run and watch" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "File an issue" }).click();
  await expect.element(dialog.getByRole("alert")).toHaveTextContent("Check not found.");
  await dialog.getByRole("button", { name: "File an issue" }).click();
  const filing = dialog.getByRole("button", { name: "Filing…" });
  await expect.element(filing).toBeDisabled();
  resolve({ _tag: "Success", value: "issue" });
  await expect
    .element(dialog.getByRole("link", { name: "Issue filed" }))
    .toHaveAttribute("href", "/issues");
  await expect
    .element(dialog.getByRole("button", { name: "File an issue" }))
    .not.toBeInTheDocument();
  expect(state.reportIssue).toHaveBeenCalledTimes(2);
  expect(state.reportIssue).toHaveBeenLastCalledWith({ environmentId, input: { runId: "run" } });
});

it("reports a failing check on GitHub without the website or prompts", async () => {
  setup([
    run({
      status: "complete",
      outcome: "partial",
      answers: [
        ...all.slice(0, 3),
        answer("p2", "perplexity", { status: "failed", reason: "Perplexity did not respond." }),
      ],
    }),
  ]);
  await using screen = await render(
    <RunCheckButton environmentId={environmentId} domain={domain} onViewResults={() => {}} />,
  );
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  await screen.getByRole("button", { name: "Run and watch" }).click();
  await page.getByRole("button", { name: "Report on GitHub" }).click();
  expect(open).toHaveBeenCalledOnce();
  const url = new URL(String(open.mock.calls[0]?.[0]));
  expect(url.pathname).toBe("/QualityUnit/amicited-desktop/issues/new");
  expect(url.searchParams.get("title")).toBe("AI visibility check failed: Perplexity");
  const body = url.searchParams.get("body") ?? "";
  expect(body).toContain("Perplexity: failed · Perplexity did not respond.");
  for (const hidden of ["northwind", "best crm for small teams", "cheapest help desk"])
    expect(`${url.searchParams.get("title")}\n${body}`.toLowerCase()).not.toContain(hidden);
  expect(state.reportIssue).not.toHaveBeenCalled();
});

it("goes to the results when the check has ended", async () => {
  setup([run({ status: "complete", outcome: "ok", total: 2, answers: all.slice(0, 2) })]);
  const onViewResults = vi.fn();
  await using screen = await render(
    <RunCheckButton environmentId={environmentId} domain={domain} onViewResults={onViewResults} />,
  );
  await screen.getByRole("button", { name: "Run and watch" }).click();
  await page.getByRole("button", { name: "View results" }).click();
  expect(onViewResults).toHaveBeenCalledOnce();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});
