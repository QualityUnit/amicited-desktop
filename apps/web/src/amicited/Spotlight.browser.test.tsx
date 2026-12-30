import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { Spotlight } from "./Spotlight";

vi.mock("../marketingDomains", () => ({
  useDomains: () => ({
    loaded: true,
    rows: [
      { projectId: "other", hostname: "other.example", workspaceId: "other-workspace" },
      {
        projectId: "selected",
        hostname: "selected.example",
        workspaceId: "selected-workspace",
        domainId: "domain",
      },
    ],
  }),
}));
vi.mock("../marketingDomainStore", () => ({ lastDomains: new Map([["fixture", "selected"]]) }));
vi.mock("./amicitedAccount", () => ({
  useAmicitedAccount: () => ({
    account: { workspaces: [{ id: "selected-workspace", access: "full" }] },
  }),
}));
vi.mock("./amicitedTracking", () => ({
  useTracking: () => ({
    environmentId: "fixture",
    loaded: true,
    snapshot: { configs: [], usage: { limit: 20, used: 9 } },
  }),
}));

it("introduces unused capacity to a returning user and opens the selected website only once", async () => {
  const key = "amicited:visibility-intro:fixture:selected-workspace";
  const oldTour = "amicited:spotlight-seen";
  const previous = localStorage.getItem(oldTour);
  localStorage.setItem(oldTour, "1");
  localStorage.removeItem(key);
  try {
    await using screen = await render(<Spotlight />, { router: "/home" });
    await expect.element(page.getByText(/11 more prompts/)).toBeVisible();
    await page.getByRole("button", { name: "Choose prompts" }).click();
    await vi.waitFor(() =>
      expect(screen.router?.state.location).toMatchObject({
        pathname: "/visibility",
        search: { site: "selected", tab: "prompts", add: true },
      }),
    );
    await screen.rerender(<Spotlight key="reopen" />);
    await expect
      .element(page.getByRole("button", { name: "Choose prompts" }))
      .not.toBeInTheDocument();
  } finally {
    localStorage.removeItem(key);
    if (previous === null) localStorage.removeItem(oldTour);
    else localStorage.setItem(oldTour, previous);
  }
});
