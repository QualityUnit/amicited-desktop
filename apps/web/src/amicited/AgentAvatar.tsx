import { SignalMark, type SignalState } from "@amicited/ui-marketing";
import type { AgentColor, AgentFace, MarketingAgent } from "@t3tools/contracts";

const levels = {
  rising: [0.25, 0.5, 0.75, 1],
  falling: [1, 0.75, 0.5, 0.25],
  peak: [0.45, 1, 1, 0.45],
  valley: [1, 0.45, 0.45, 1],
  wave: [0.5, 1, 0.5, 1],
  steps: [0.35, 0.35, 1, 1],
} as const satisfies Record<AgentFace, readonly number[]>;

export function agentAvatarState(agent: Pick<MarketingAgent, "runs" | "enabled">): SignalState {
  const latest = agent.runs[0];
  if (latest?.status === "running") return "working";
  if (latest?.status === "failed") return "attention";
  if (!agent.enabled) return "resting";
  return latest ? "done" : "listening";
}

export function AgentAvatar({
  agent,
  size,
  state = "listening",
}: {
  agent: { color: AgentColor; avatar: AgentFace; name?: string };
  size: number;
  state?: SignalState;
}) {
  return (
    <SignalMark
      className="size-auto shrink-0 opacity-100"
      style={{ color: `var(--am-agent-${agent.color})` }}
      size={size}
      state={state}
      levels={levels[agent.avatar]}
      warningBar={false}
      {...(agent.name ? { label: `${agent.name} avatar` } : {})}
    />
  );
}
