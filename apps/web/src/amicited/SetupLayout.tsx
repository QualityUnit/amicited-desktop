import type { ComponentProps, ReactNode } from "react";
import { AmICitedMark } from "@amicited/ui-marketing";
import { ArrowLeft } from "lucide-react";
import { Button } from "../components/ui/button";
import { SetupSteps, type SetupStep } from "./SetupSteps";
import { WindowDragStrip } from "./WindowDragStrip";
import { aiAppIcons } from "./aiAppIcons";
import { SetupMascot } from "./SetupMascot";
import hz from "./assets/onboarding/hz-containers.svg";
import liveAgent from "./assets/onboarding/liveagent.svg";
import castico from "./assets/onboarding/castico.png";
import postAffiliate from "./assets/onboarding/postaffiliatepro.svg";

const copyrightYear = new Date().getFullYear();

type Pose = ComponentProps<typeof SetupMascot>["pose"];
const poses = {
  account: "wave",
  assistant: "work",
  website: "wave",
  apps: "work",
  prompts: "write",
  profile: "chart",
} as const;
const brandPortrait = [
  "Will AI recommend",
  "your brand?",
  "See which assistants mention your brand and which ones link to your website.",
];
const portraits = {
  account: brandPortrait,
  assistant: [
    "One assistant for",
    "all your work.",
    "It answers your chats, audits your website and helps fix what it finds.",
  ],
  website: brandPortrait,
  apps: [
    "Compare answers",
    "across AI apps.",
    "Ask the same questions in each app to see where your brand appears.",
  ],
  prompts: [
    "What would your",
    "customers ask?",
    "Keep your brand out of the prompts to see whether AI brings it up on its own.",
  ],
  profile: [
    "Turn insights into",
    "website fixes.",
    "Your agent can use audit findings to suggest changes to your site.",
  ],
};
function SetupPortrait({ step, pose }: { step: SetupStep; pose: Pose }) {
  const [heading, accent, summary] = portraits[step];
  return (
    <aside data-am="am-setup-panel">
      <div>
        <div data-am="am-mark-portrait" aria-hidden="true">
          <svg viewBox="0 0 400 278" fill="currentColor">
            <path d="M83 117q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8ZM292 44q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11ZM340 157q1 5 6 6-5 1-6 6-1-5-6-6 5-1 6-6Z" />
          </svg>
          <SetupMascot pose={pose} />
          {(["chatgpt", "google_overviews", "perplexity", "claude"] as const).map((engine) => {
            const Icon = aiAppIcons[engine];
            return (
              <div key={engine}>
                <Icon />
              </div>
            );
          })}
        </div>
        <hgroup>
          <h2>
            {heading} <em>{accent}</em>
          </h2>
          <p>{summary}</p>
        </hgroup>
      </div>
      <footer>
        Teams using AmICited
        <div>
          <img src={liveAgent} alt="LiveAgent" />
          <img src={postAffiliate} alt="Post Affiliate Pro" />
          <img src={hz} alt="HZ Containers" />
          <img src={castico} alt="Castico" />
        </div>
      </footer>
    </aside>
  );
}

export function SetupLayout({
  step,
  cloud = false,
  localSetup = false,
  needsProfile = false,
  pose = poses[step],
  title,
  summary,
  actions,
  back,
  backLabel = "Back",
  busy,
  children,
}: {
  step: SetupStep;
  cloud?: boolean;
  localSetup?: boolean;
  needsProfile?: boolean;
  pose?: Pose;
  title: ReactNode;
  summary?: ReactNode;
  actions?: ReactNode;
  back?: () => void;
  backLabel?: string;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <main
      key={step}
      data-am="am-setup"
      data-onboarding-surface=""
      data-setup-step={step}
      aria-label={step === "account" ? "AmICited account" : "AmICited setup"}
    >
      <WindowDragStrip />
      <div data-am="am-setup-frame">
        <header>
          <div data-am="am-setup-brand">
            <AmICitedMark />
          </div>
          <div data-am="am-setup-actions">
            {actions}
            {back && (
              <Button variant="ghost" onClick={back} disabled={busy}>
                <ArrowLeft aria-hidden="true" />
                {backLabel}
              </Button>
            )}
          </div>
        </header>
        <div data-am="am-setup-main">
          <div>
            <header>
              <SetupSteps
                localSetup={localSetup}
                step={step}
                cloud={cloud}
                needsProfile={needsProfile}
              />
              <h1>{title}</h1>
              {summary && <p>{summary}</p>}
            </header>
            {children}
          </div>
        </div>
        <SetupPortrait step={step} pose={pose} />
        <footer>© {copyrightYear} FlowHunt</footer>
      </div>
    </main>
  );
}
