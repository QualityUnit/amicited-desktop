import { DomainName } from "~/amicited/DomainLogo";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle } from "../components/ui/popover";
import { observeResize } from "../lib/observeResize";
import { useDomains } from "../marketingDomains";
import { useThreadRouteRef } from "../hooks/useThreadRouteTarget";
import { useCloudApprovals } from "../rpc/amicitedApprovals";
import { useThreadShell, useTimelineVisibleTurnItems } from "../state/entities";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import { MarketingLink } from "@amicited/ui-marketing";
import { defaultDomain } from "@amicited/cloud-client/setup";
import { lastDomains } from "../marketingDomainStore";
import { countryName, useTracking } from "./amicitedTracking";
import { useAmicitedAccount } from "./amicitedAccount";
import { ArrowRight, Cloud, Monitor } from "lucide-react";

const SEEN_KEY = "amicited:spotlight-seen";

type Step = "visibility" | "issues" | "chat";

function initialTour(introKey: string, onboarding: boolean): { step: Step | null; full: boolean } {
  if (onboarding) return { step: "visibility", full: true };
  try {
    const saved = localStorage.getItem(introKey);
    if (saved === "visibility" || saved === "issues" || saved === "chat")
      return { step: saved, full: true };
    const full = !localStorage.getItem(SEEN_KEY);
    return { step: !saved ? "visibility" : full ? "issues" : null, full };
  } catch {
    return { step: null, full: false };
  }
}

function saveProgress(key: string, value: Step | "1") {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked.
  }
}

interface Frame {
  readonly element: HTMLElement;
  readonly rect: DOMRect;
}

function findTarget(step: Step, hostname: string): HTMLElement | null {
  const selectors = {
    visibility: ['[data-spotlight="visibility"]'],
    issues: [
      '[data-spotlight="audit"]',
      '[data-spotlight="issues-page"]',
      '[data-spotlight="issues"]',
    ],
    chat: [
      `[data-sidebar-action-for][aria-label="New chat in ${CSS.escape(hostname)}"]`,
      '[data-sidebar-action-for^="folder:"][aria-label^="New chat in "]',
    ],
  }[step];
  for (const selector of selectors) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element && element.getClientRects().length > 0) return element;
  }
  return null;
}

const centered = {
  getBoundingClientRect: () => new DOMRect(window.innerWidth / 2, window.innerHeight / 3, 0, 0),
};

interface CloudCheck {
  projectId: string;
  country: string;
  count: number;
  start(): void;
  dismiss(): void;
}

export function Spotlight({ check }: { check?: CloudCheck | undefined }) {
  const domains = useDomains();
  const tracking = useTracking();
  const { account } = useAmicitedAccount();
  const env = tracking.environmentId;
  const domain = check
    ? domains.rows.find((row) => row.projectId === check.projectId)
    : defaultDomain(domains.rows, env ? lastDomains.get(env) : undefined);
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
      check={check}
      localCountry={tracking.snapshot.country}
      introKey={introKey}
      hostname={domain.hostname}
      projectId={domain.projectId}
      dashboard={domain.domainId ? cloudPageUrl("dashboard", domain) : null}
      configured={configured}
      cloud={workspace?.access === "full"}
      limit={limit}
      remaining={Math.max(0, limit - used)}
    />
  );
}

function Tour({
  check,
  localCountry,
  introKey,
  hostname,
  projectId,
  configured,
  cloud,
  limit,
  remaining,
  dashboard,
}: {
  dashboard: string | null;
  check: CloudCheck | undefined;
  localCountry: string;
  introKey: string;
  hostname: string;
  projectId: string;
  configured: boolean;
  cloud: boolean;
  limit: number;
  remaining: number;
}) {
  const navigate = useNavigate();
  const onIssues = useLocation({ select: (location) => location.pathname === "/issues" });
  const [{ step, full }, setTour] = useState(() => initialTour(introKey, Boolean(check)));
  const [frame, setFrame] = useState<Frame | null>(null);
  const route = useThreadRouteRef();
  const tourThread = step && full ? route : null;
  const thread = useThreadShell(tourThread);
  const approvals = useCloudApprovals(tourThread?.environmentId);
  const items = useTimelineVisibleTurnItems(tourThread);
  const paused =
    (!full && route !== null) ||
    thread?.hasPendingApprovals ||
    thread?.hasPendingUserInput ||
    thread?.latestRun?.status === "failed" ||
    (thread?.latestRun &&
      items.some(
        ({ item }) =>
          item.runId === thread.latestRun?.runId &&
          item.type === "error" &&
          item.status === "failed",
      )) ||
    approvals.some((request) => request.threadId === route?.threadId);

  const go = (next: Step | null) => {
    // The app picker unmounts the tour. Save the next step before handing control to setup.
    saveProgress(introKey, next ?? "1");
    if (!next) {
      check?.dismiss();
      saveProgress(SEEN_KEY, "1");
    }
    setTour({ step: next, full });
  };
  const finish = () => go(null);
  const continueTour = () => go(full ? "issues" : null);
  const finishOnNewChat = useEffectEvent(() => finish());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follows a DOM element owned by other components as it mounts, moves and resizes.
  useEffect(() => {
    if (!step || paused) return;
    let element: HTMLElement | null | undefined;
    const measure = () =>
      setFrame(element ? { element, rect: element.getBoundingClientRect() } : null);
    let detach = () => {};
    const locate = () => {
      const next = findTarget(step, hostname);
      if (next === element) return;
      detach();
      element = next;
      const stopResize = next ? observeResize(next, measure) : () => {};
      if (step === "chat") next?.addEventListener("click", finishOnNewChat);
      detach = () => {
        stopResize();
        next?.removeEventListener("click", finishOnNewChat);
      };
      measure();
    };
    const mutations = new MutationObserver(locate);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    locate();
    return () => {
      mutations.disconnect();
      detach();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step, hostname, paused]);

  if (!step || paused) return null;
  const intro = step === "visibility";
  const issues = step === "issues";
  const manage = configured || remaining === 0;
  const site = <DomainName hostname={hostname} />;

  const rect = frame?.rect;
  const openVisibility = () => {
    continueTour();
    if (check && !manage) {
      check.dismiss();
      return check.start();
    }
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
          if (!open && details.reason === "escape-key") finish();
          if (!open && intro && details.reason === "outside-press") continueTour();
        }}
      >
        <PopoverPopup
          anchor={frame?.element ?? centered}
          side={frame && !(issues && onIssues) ? "right" : "bottom"}
          align={frame ? "start" : "center"}
          sideOffset={12}
          width={check && intro ? "lg" : "md"}
        >
          <div className="flex flex-col gap-3">
            {intro ? (
              <>
                <div className="flex items-center gap-2 text-xs font-medium text-primary">
                  <Monitor className="size-4" /> AI Visibility <ArrowRight className="size-3.5" />
                  {dashboard ? (
                    <>
                      <Cloud className="size-4" /> AmICited dashboard
                    </>
                  ) : (
                    "This computer"
                  )}
                  {full && <span className="ml-auto text-muted-foreground">1 of 3</span>}
                </div>
                <PopoverTitle>
                  {configured
                    ? "Your daily AI checks are set up"
                    : !remaining
                      ? "Your free prompts are in use"
                      : check
                        ? "Monitor prompts daily for free"
                        : cloud
                          ? "Monitor more AI search prompts"
                          : "Does AI recommend your brand?"}
                </PopoverTitle>
                {check && (
                  <p className="text-sm">
                    {check.count === 1 ? "Your prompt is" : `Your ${check.count} prompts are`}{" "}
                    scheduled for a one-time cloud check ({countryName(check.country)}).{" "}
                    {dashboard && (
                      <MarketingLink
                        href={dashboard}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        View results in AmICited
                      </MarketingLink>
                    )}
                  </p>
                )}
                <p className="text-sm text-muted-foreground">
                  {configured ? (
                    <>
                      Keep Desktop running to check {site} daily. Open AI Visibility here to manage
                      prompts
                      {dashboard
                        ? " and see results in your AmICited dashboard."
                        : " and review your checks."}
                    </>
                  ) : !remaining ? (
                    <>
                      All {limit} daily prompts on this computer are in use. Pause a prompt to make
                      room for another.
                    </>
                  ) : check ? (
                    <>
                      Choose different prompts for daily monitoring. This computer can check up to{" "}
                      {remaining}
                      {remaining < limit ? " more" : ""} {remaining === 1 ? "prompt" : "prompts"}{" "}
                      daily{" "}
                      {localCountry === "ZZ"
                        ? "on this computer"
                        : `from ${countryName(localCountry)}`}{" "}
                      without cloud credits. Keep Desktop open to run checks and upload answers to
                      your dashboard.
                    </>
                  ) : (
                    <>
                      This computer can check {remaining}
                      {remaining < limit ? " more" : ""} prompts daily for free.{" "}
                      {dashboard ? (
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
                  <Button size="sm" variant="ghost" onClick={continueTour}>
                    {configured ? "Got it" : "Maybe later"}
                  </Button>
                  <Button size="sm" onClick={openVisibility}>
                    {configured
                      ? "View progress"
                      : !remaining
                        ? "Manage prompts"
                        : check
                          ? "Set up free monitoring"
                          : "Choose prompts"}
                    <ArrowRight />
                  </Button>
                </div>
                {full && (
                  <Button size="sm" variant="link" onClick={finish}>
                    Skip tour
                  </Button>
                )}
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">{issues ? "2 of 3" : "3 of 3"}</p>
                <PopoverTitle>
                  {issues ? "Run a website audit in Issues" : "Start a new chat"}
                </PopoverTitle>
                <p className="text-sm text-muted-foreground">
                  {issues ? (
                    onIssues ? (
                      <>
                        Start an audit for {site} or check its progress here. Your assistant lists
                        the most important fixes first.
                      </>
                    ) : (
                      <>
                        Open Issues to audit {site} and see what to fix first. If an audit is
                        already running, you can follow its progress there.
                      </>
                    )
                  ) : (
                    <>
                      Click the pencil beside {site} to start a new thread. Ask your assistant to
                      fix an issue or draft a post.
                    </>
                  )}
                </p>
                <div className="flex items-center gap-2">
                  {issues && !onIssues && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void navigate({ to: "/issues", search: { site: projectId } })}
                    >
                      Open Issues
                    </Button>
                  )}
                  <span className="flex-1" />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => go(issues ? "visibility" : "issues")}
                  >
                    Back
                  </Button>
                  <Button size="sm" onClick={() => go(issues ? "chat" : null)}>
                    {issues ? "Next" : "Done"}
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
