/* oxlint-disable shadcn/no-unknown-classes -- AmICited marketing styles own these classes. */
import { AmICitedLogo } from "@amicited/ui-marketing";
import {
  Braces,
  Globe,
  Link2,
  MessageSquare,
  PenLine,
  Search,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { ClaudeAI, OpenAI } from "../components/Icons";
import { DomainLogo } from "./DomainLogo";

/** Paid setup: the tracked site's real results feed the agent, and the agent grows sales. */
export function SetupAgentShowcase({
  hostname,
  promptCount,
}: {
  hostname: string | undefined;
  promptCount: number | null;
}) {
  return (
    <section data-am="am-setup-cloud">
      <div
        className="am-grow-panel"
        role="img"
        aria-label="AI apps answer questions about your website, your agent in Claude or Codex makes the fixes, and your sales grow."
      >
        <div className="am-grow-flow">
          <div className="am-grow-card" data-card="answer">
            {promptCount != null && (
              <span className="am-grow-count">
                <MessageSquare />
                {promptCount}
              </span>
            )}
            <div className="am-grow-engines">
              <span>
                <OpenAI />
              </span>
              <span>
                <ClaudeAI />
              </span>
              <span>
                <Sparkles />
              </span>
              <span>
                <Search />
              </span>
            </div>
            <div className="am-grow-answer">
              <i style={{ width: "92%" }} />
              <i style={{ width: "62%" }} />
              <span className="am-grow-cite">
                {hostname ? (
                  <DomainLogo hostname={hostname} fallback={<Globe />} className="" />
                ) : (
                  <Globe />
                )}
                <b>{hostname ?? "Your website"}</b>
              </span>
              <i style={{ width: "78%" }} />
            </div>
          </div>
          <span className="am-grow-beam" data-beam="1" />
          <div className="am-grow-agent">
            <span className="am-grow-ring">
              <span>
                <AmICitedLogo size={30} />
              </span>
            </span>
            <div className="am-grow-hosts">
              <span>
                <ClaudeAI />
              </span>
              <span>
                <OpenAI />
              </span>
            </div>
            <div className="am-grow-acts">
              <span>
                <PenLine />
              </span>
              <span>
                <Braces />
              </span>
              <span>
                <Link2 />
              </span>
            </div>
          </div>
          <span className="am-grow-beam" data-beam="2" />
          <div className="am-grow-card" data-card="sales">
            <span className="am-grow-up">
              <TrendingUp />
              Sales
            </span>
            <div className="am-grow-bars">
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
          </div>
        </div>
      </div>
      <p className="am-grow-manage">
        <a href="https://app.flowhunt.io/amicited" target="_blank" rel="noreferrer">
          Manage prompts in AmICited
        </a>
      </p>
    </section>
  );
}
