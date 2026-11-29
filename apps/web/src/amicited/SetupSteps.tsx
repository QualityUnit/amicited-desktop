import { WizardSteps } from "../components/ui/wizard";

const LABELS = {
  account: "Account",
  website: "Website",
  cloud: "Tracking",
  assistant: "Assistant",
  apps: "AI apps",
  prompts: "Prompts",
};
type SetupStep = keyof typeof LABELS;
const FREE: readonly SetupStep[] = ["account", "website", "assistant", "apps", "prompts"];
// Paid workspaces are tracked in the cloud, so they skip the AI apps and Prompts steps.
const PAID: readonly SetupStep[] = ["account", "website", "cloud", "assistant"];

export function SetupSteps({ step, paid = false }: { step: SetupStep; paid?: boolean }) {
  const flow = paid && PAID.includes(step) ? PAID : FREE;
  return (
    <div data-am="am-setup-steps">
      <WizardSteps steps={flow.map((item) => LABELS[item])} currentStep={flow.indexOf(step)} />
    </div>
  );
}
