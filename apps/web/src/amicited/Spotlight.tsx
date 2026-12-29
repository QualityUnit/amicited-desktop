import { DomainName } from "~/amicited/DomainLogo";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle } from "../components/ui/popover";
import { observeResize } from "../lib/observeResize";
import { useDomains } from "../marketingDomains";
import { defaultDomain } from "@amicited/cloud-client/setup";
import { lastDomains } from "../marketingDomainStore";
import { useTracking } from "./amicitedTracking";
import { useAmicitedAccount } from "./amicitedAccount";
import { ArrowRight, Cloud, Monitor } from "lucide-react";

const SEEN_KEY = "amicited:spotlight-seen";

interface Step {
  /** Selectors; the first one on screen wins. */
  readonly targets: ReadonlyArray<string>;
  readonly path?: "/issues";
  readonly title: string;
  readonly body: (site: ReactNode) => ReactNode;
}

const tour: ReadonlyArray<Step> = [
  {
    targets: ['[data-spotlight="issues"]'],
    title: "Start here: Issues",
    body: (site) => (
      <>Your to-do list for {site}, most important first. Open an issue to work on it in chat.</>
    ),
  },
  {
    targets: ['[data-spotlight="audit"]', '[data-spotlight="issues-page"]'],
    path: "/issues",
    title: "Check your website",
    body: () =>
      "An agent audits your website every day and files what it finds as issues. Run it any time from here.",
  },
  {
    targets: ['[data-sidebar-row^="folder:"]'],
    title: "Chats",
    body: () =>
      "Your chats live under each website. Start one to write a post, research keywords or ask about your results.",
  },
];
const visibility: Step = {
  targets: ['[data-spotlight="visibility"]'],
  title: "AI Visibility",
  body: () => null,
};

// Storage can be missing or blocked; then the tour stays quiet rather than showing on every launch.
function seen(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return true;
  }
}

function markSeen(key: string) {
  try {
    localStorage.setItem(key, "1");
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

export function Spotlight() {
  const domains = useDomains();
  const tracking = useTracking();
  const { account } = useAmicitedAccount();
  const env = tracking.environmentId;
  const domain = defaultDomain(domains.rows, env ? lastDomains.get(env) : undefined);
  if (!env || !domain || !domains.loaded || (!tracking.loaded && !tracking.failed)) return null;
  const workspace = account?.workspaces.find((w) => w.id === domain.workspaceId);
  const configured = tracking.snapshot.configs.some(
    (c) => c.projectId === domain.projectId && c.engines.length && c.prompts.some((p) => p.enabled),
  );
  const { used, limit } = tracking.snapshot.usage;
  const introKey = `amicited:visibility-intro:${env}:${domain.workspaceId ?? domain.projectId}`;
  return (
    <Tour
      key={introKey}
      introKey={introKey}
      hostname={domain.hostname}
      projectId={domain.projectId}
      linked={!!domain.domainId}
      configured={configured}
      cloud={workspace?.access === "full"}
      limit={limit}
      remaining={Math.max(0, limit - used)}
    />
  );
}

function Tour({
  introKey,
  hostname,
  projectId,
  configured,
  cloud,
  limit,
  remaining,
  linked,
}: {
  linked: boolean;
  introKey: string;
  hostname: string;
  projectId: string;
  configured: boolean;
  cloud: boolean;
  limit: number;
  remaining: number;
}) {
  const navigate = useNavigate();
  const [steps] = useState(() => [
    ...(seen(introKey) ? [] : [visibility]),
    ...(seen(SEEN_KEY) ? [] : tour),
  ]);
  const [index, setIndex] = useState<number | null>(0);
  const [frame, setFrame] = useState<Frame | null>(null);
  const current = index === null ? undefined : steps[index];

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

  if (index === null || !current) return null;
  const intro = current === visibility;
  const manage = configured || remaining === 0;
  const site = <DomainName hostname={hostname} />;

  const finish = () => {
    markSeen(introKey);
    markSeen(SEEN_KEY);
    setIndex(null);
  };
  const go = (next: number) => {
    if (intro) markSeen(introKey);
    const step = steps[next];
    if (!step) return finish();
    setIndex(next);
    if (step.path) void navigate({ to: step.path });
  };
  const last = index === steps.length - 1;
  const rect = frame?.rect;
  const openVisibility = () => {
    finish();
    void navigate({
      to: "/visibility",
      search: {
        site: projectId,
        tab: configured ? "dashboard" : "prompts",
        ...(!manage ? { add: true } : {}),
      },
    });
  };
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
          if (
            !open &&
            (details.reason === "escape-key" || (intro && details.reason === "outside-press"))
          )
            finish();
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
            {intro ? (
              <>
                <div className="flex items-center gap-2 text-xs font-medium text-primary">
                  <Monitor className="size-4" /> AI Visibility <ArrowRight className="size-3.5" />
                  {linked ? (
                    <>
                      <Cloud className="size-4" /> AmICited dashboard
                    </>
                  ) : (
                    "This computer"
                  )}
                </div>
                <PopoverTitle>
                  {configured
                    ? "Your daily AI checks are set up"
                    : !remaining
                      ? "Your free prompts are in use"
                      : cloud
                        ? "Monitor more AI search prompts"
                        : "Does AI recommend your brand?"}
                </PopoverTitle>
                <p className="text-sm text-muted-foreground">
                  {configured ? (
                    <>
                      Keep Desktop running to check {site} daily. Open AI Visibility here to manage
                      prompts
                      {linked
                        ? " and see results in your AmICited dashboard."
                        : " and review your checks."}
                    </>
                  ) : !remaining ? (
                    <>
                      All {limit} daily prompts on this computer are in use. Pause a prompt to make
                      room for another.
                    </>
                  ) : (
                    <>
                      This computer can check {remaining}
                      {remaining < limit ? " more" : ""} prompts daily for free.{" "}
                      {linked ? (
                        <>See answers and sources for {site} in your AmICited dashboard.</>
                      ) : (
                        <>
                          See which apps name {site} here. Dashboard sync needs a matching website
                          in AmICited.
                        </>
                      )}{" "}
                      {cloud && "Your cloud schedule stays the same."}
                    </>
                  )}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button size="sm" variant="ghost" onClick={finish}>
                    {configured ? "Got it" : "Maybe later"}
                  </Button>
                  <Button size="sm" onClick={openVisibility}>
                    {configured
                      ? "View progress"
                      : !remaining
                        ? "Manage prompts"
                        : "Choose prompts"}
                    <ArrowRight />
                  </Button>
                </div>
                {!last && (
                  <Button size="sm" variant="link" onClick={() => go(index + 1)}>
                    Continue the workspace tour
                  </Button>
                )}
              </>
            ) : (
              <>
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
              </>
            )}
          </div>
        </PopoverPopup>
      </Popover>
    </>
  );
}
