import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle } from "../components/ui/popover";
import { observeResize } from "../lib/observeResize";
import { useDomains } from "../marketingDomains";

const SEEN_KEY = "amicited:spotlight-seen";
/** The command palette replays the tour with this window event. */
export const SPOTLIGHT_EVENT = "amicited-spotlight";

interface Step {
  /** Selectors; the first one on screen wins. */
  readonly targets: ReadonlyArray<string>;
  readonly path?: "/issues";
  readonly title: string;
  readonly body: (site: string) => string;
}

const steps: ReadonlyArray<Step> = [
  {
    targets: ['[data-spotlight="issues"]'],
    title: "Start here: Issues",
    body: (site) =>
      `Your to-do list for ${site}, most important first. An agent is setting up your account right now: it runs a site audit, starts AI visibility checks and reads your AmICited reports. Every problem it finds becomes an issue. Anything that needs your login, like Search Console, shows up as a Connect issue.`,
  },
  {
    targets: ['[data-spotlight="audit"]', '[data-spotlight="issues-page"]'],
    path: "/issues",
    title: "Watch it work",
    body: () =>
      "Setup runs now, then the audit repeats every morning. Issues appear as they are found. Press Start on one and an agent works on the fix with you.",
  },
  {
    targets: ['[data-spotlight="visibility"]'],
    title: "AI Visibility",
    body: (site) =>
      `See how often AI assistants like ChatGPT mention ${site} for the prompts you track, and which competitors they name instead.`,
  },
  {
    targets: ['[data-sidebar-row^="folder:"]'],
    title: "Chats",
    body: () =>
      "Your chats live under each website. Start one to write a post, research keywords or ask about your results.",
  },
];

// Storage can be missing or blocked; then the tour stays quiet rather than showing on every launch.
function seen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== null;
  } catch {
    return true;
  }
}

function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // The tour simply shows again next launch.
  }
}

interface Frame {
  readonly element: HTMLElement;
  readonly rect: DOMRect;
}

function findTarget(selectors: ReadonlyArray<string>): HTMLElement | null {
  for (const selector of selectors) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element && element.getClientRects().length > 0) return element;
  }
  return null;
}

const centered = {
  getBoundingClientRect: () => new DOMRect(window.innerWidth / 2, window.innerHeight / 3, 0, 0),
};

/** A one-time tour of the marketer shell, shown after setup and replayable from the command palette. */
export function Spotlight() {
  const domains = useDomains();
  const navigate = useNavigate();
  const [index, setIndex] = useState<number | null>(() => (seen() ? null : 0));
  const [frame, setFrame] = useState<Frame | null>(null);
  const current = index === null ? undefined : steps[index];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The command palette lives outside this tree and replays the tour through a window event.
  useEffect(() => {
    const replay = () => setIndex(0);
    window.addEventListener(SPOTLIGHT_EVENT, replay);
    return () => window.removeEventListener(SPOTLIGHT_EVENT, replay);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follows a DOM element owned by other components as it mounts, moves and resizes.
  useEffect(() => {
    if (!current) return;
    let element: HTMLElement | null = null;
    const measure = () =>
      setFrame(element ? { element, rect: element.getBoundingClientRect() } : null);
    let stopResize = () => {};
    const locate = () => {
      const next = findTarget(current.targets);
      if (next === element) return;
      stopResize();
      element = next;
      stopResize = element ? observeResize(element, measure) : () => {};
      measure();
    };
    const mutations = new MutationObserver(locate);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    locate();
    return () => {
      mutations.disconnect();
      stopResize();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [current]);

  if (index === null || !current || !domains.loaded || domains.rows.length === 0) return null;

  const finish = () => {
    markSeen();
    setIndex(null);
  };
  const go = (next: number) => {
    const step = steps[next];
    if (!step) return finish();
    setIndex(next);
    if (step.path) void navigate({ to: step.path });
  };
  const last = index === steps.length - 1;
  const site = domains.rows.length === 1 ? domains.rows[0]!.hostname : "your websites";
  const rect = frame?.rect;
  return (
    <>
      <svg aria-hidden="true" className="pointer-events-none fixed inset-0 z-[120] size-full">
        <defs>
          <mask id="amicited-spotlight-cutout">
            <rect width="100%" height="100%" className="fill-white" />
            {rect ? (
              <rect
                x={rect.left - 4}
                y={rect.top - 4}
                width={rect.width + 8}
                height={rect.height + 8}
                rx={8}
                className="fill-black"
              />
            ) : null}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          mask="url(#amicited-spotlight-cutout)"
          className="fill-black/45"
        />
      </svg>
      {rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-[120] rounded-lg ring-2 ring-primary"
          style={{
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
          }}
        />
      ) : null}
      <Popover
        open
        onOpenChange={(open, details) => {
          // Clicking the highlighted control is part of the tour, so only Escape ends it early.
          if (!open && details.reason === "escape-key") finish();
        }}
      >
        <PopoverPopup
          anchor={frame?.element ?? centered}
          side={frame ? "right" : "bottom"}
          align={frame ? "start" : "center"}
          sideOffset={12}
          width="md"
        >
          <div className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">
              {index + 1} of {steps.length}
            </p>
            <PopoverTitle>{current.title}</PopoverTitle>
            <p className="text-sm text-muted-foreground">{current.body(site)}</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={finish}>
                Skip tour
              </Button>
              <span className="flex-1" />
              {index > 0 ? (
                <Button size="sm" variant="outline" onClick={() => go(index - 1)}>
                  Back
                </Button>
              ) : null}
              <Button size="sm" onClick={() => (last ? finish() : go(index + 1))}>
                {last ? "Done" : "Next"}
              </Button>
            </div>
          </div>
        </PopoverPopup>
      </Popover>
    </>
  );
}
