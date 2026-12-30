const LABELS = {
  account: "Account",
  assistant: "AI assistant",
  website: "Website",
  profile: "Profile",
  apps: "AI apps",
  prompts: "Prompts",
};
export type SetupStep = keyof typeof LABELS;
const LOCAL: readonly SetupStep[] = ["apps", "prompts"];
const FREE: readonly SetupStep[] = ["account", "assistant", "website", "apps", "prompts"];
const CLOUD: readonly SetupStep[] = ["account", "assistant", "website", "prompts"];
const PROFILE: readonly SetupStep[] = [...CLOUD, "profile"];

export function SetupSteps({
  step,
  cloud,
  localSetup,
  needsProfile,
}: {
  step: SetupStep;
  cloud: boolean;
  localSetup: boolean;
  needsProfile: boolean;
}) {
  const flow = localSetup ? LOCAL : cloud ? (needsProfile ? PROFILE : CLOUD) : FREE;
  const position = flow.indexOf(step) + 1;
  return (
    <span
      data-am="am-setup-progress"
      role="progressbar"
      aria-label={`Setup progress, ${LABELS[step]}`}
      aria-valuetext={`Step ${position} of ${flow.length}`}
      aria-valuenow={position}
      aria-valuemin={1}
      aria-valuemax={flow.length}
    >
      {flow.map((item, index) => (
        <i key={item} data-complete={index < position} />
      ))}
      Step {position} of {flow.length}
    </span>
  );
}
