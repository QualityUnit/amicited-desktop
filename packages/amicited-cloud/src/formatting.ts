export function formatPlanLabel(access: string | undefined, plan?: string) {
  if (plan === "Agency") return "Premium";
  if (plan === "Paid" || plan === "Plan not confirmed") return "Unknown";
  return plan || (access === "free" ? "Free" : "Unknown");
}
export function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}
