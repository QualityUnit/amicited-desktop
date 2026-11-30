import { expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import type { DomainVisibility } from "@amicited/cloud-client/visibility";
import { analyzeVisibilityPrompt } from "@amicited/cloud-client/issues";
import { render } from "../../test/render";
import { AiVisibilityDashboard } from "./AiVisibilityDashboard";

const state = vi.hoisted(() => ({
  newThread: (async () => null) as (...args: unknown[]) => Promise<unknown>,
}));
vi.mock("../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => state.newThread }));
const environmentId = EnvironmentId.make("fixture");

const days = ["2026-11-27", "2026-11-28", "2026-11-29"];
const visibility = (overrides: Partial<DomainVisibility> = {}): DomainVisibility => ({
  projectId: "project",
  from: "2026-10-31",
  to: "2026-11-29",
  answers: 12,
  lastDay: "2026-11-29",
  shareOfVoice: 3,
  previousShareOfVoice: 2.2,
  shareOfCitation: 2.9,
  previousShareOfCitation: 2.2,
  position: 4,
  previousPosition: 4.1,
  citedPromptShare: 37.3,
  previousCitedPromptShare: 46.2,
  days: days.map((day) => ({ day, shareOfVoice: 3, shareOfCitation: 2.9 })),
  brands: [
    { name: "Zendesk", share: 9.2, you: false, days: days.map((day) => ({ day, share: 9 })) },
    { name: "Northwind", share: 3, you: true, days: days.map((day) => ({ day, share: 3 })) },
  ],
  domains: [
    { domain: "zendesk.com", count: 31, you: false },
    { domain: "northwind.io", count: 15, you: true },
  ],
  prompts: [
    {
      promptId: "p1",
      prompt: "best help desk",
      engines: [],
      citations: 2,
      rank: 1,
      shareOfVoice: 40,
      competitors: ["Zendesk"],
    },
    {
      promptId: "p2",
      prompt: "zendesk pricing",
      engines: [],
      citations: 0,
      rank: null,
      shareOfVoice: null,
      competitors: ["Zendesk", "Freshdesk"],
    },
  ],
  ...overrides,
});

const props = () => ({
  environmentId,
  hostname: "northwind.io",
  visibility: visibility(),
  loading: false,
  failed: false,
  onRetry: vi.fn(),
  trackedPromptIds: ["p1", "p2"],
  running: false,
  onAddPrompts: vi.fn(),
  onOpenRun: vi.fn(),
});

it("leads with the AmICited dashboard and opens it in the browser", async () => {
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  const url = "https://app.flowhunt.io/amicited/dashboard?ws=w1&domainId=d1";
  await using screen = await render(<AiVisibilityDashboard {...props()} cloud={{ url }} />);
  await expect
    .element(screen.getByRole("heading", { name: "See how northwind.io shows up in AI answers" }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Open dashboard" }).click();
  expect(open).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
  // The numbers are the dashboard's; this computer only reports what it checked.
  await expect.element(screen.getByText("Share of voice")).not.toBeInTheDocument();
  await expect.element(screen.getByText("12 collected answers")).toBeVisible();
  // Without a cloud domain there is nothing to link to.
  await screen.rerender(<AiVisibilityDashboard {...props()} />);
  await expect
    .element(screen.getByRole("region", { name: "AmICited dashboard" }))
    .not.toBeInTheDocument();
});

it("starts one analysis chat for the website, and says when it could not", async () => {
  let resolve = (_: unknown) => {};
  state.newThread = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockReturnValueOnce(new Promise((r) => (resolve = r)));
  await using screen = await render(<AiVisibilityDashboard {...props()} />);
  const analyze = screen.getByRole("button", { name: "Analyze with agent" });
  await analyze.click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Could not start the chat");
  await analyze.click();
  const starting = screen.getByRole("button", { name: "Starting…" });
  await expect.element(starting).toBeDisabled();
  await starting.click({ force: true });
  resolve({ draftId: "draft", threadId: "thread" });
  await expect.element(analyze).toBeEnabled();
  expect(state.newThread).toHaveBeenCalledTimes(2);
  expect(state.newThread).toHaveBeenLastCalledWith(
    { environmentId, projectId: "project" },
    { prompt: analyzeVisibilityPrompt("northwind.io"), sendImmediately: true },
  );
});

it("shows one line for each empty state", async () => {
  const onAddPrompts = vi.fn();
  await using screen = await render(
    <AiVisibilityDashboard {...props()} trackedPromptIds={[]} onAddPrompts={onAddPrompts} />,
  );
  await screen.getByRole("button", { name: "Add prompts" }).click();
  expect(onAddPrompts).toHaveBeenCalledOnce();
  const analyze = screen.getByRole("button", { name: "Analyze with agent" });
  await expect.element(analyze).not.toBeInTheDocument();

  const none = visibility({ answers: 0 });
  await screen.rerender(<AiVisibilityDashboard {...props()} visibility={none} />);
  await expect.element(screen.getByText("No answers yet")).toBeVisible();
  await expect.element(analyze).not.toBeInTheDocument();

  await screen.rerender(<AiVisibilityDashboard {...props()} visibility={none} running />);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("Checking now · results appear as answers arrive");
});
