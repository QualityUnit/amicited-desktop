const illustrations = {
  visibility: (
    <>
      <circle cx="12" cy="12" r="10" strokeDasharray=".2 2.13" opacity=".55" />
      <circle cx="12" cy="12" r="7" strokeDasharray=".3 2.45" />
      <path d="M12 7q.5 4.5 5 5-4.5.5-5 5-.5-4.5-5-5 4.5-.5 5-5Z" fill="currentColor" />
    </>
  ),
  links: (
    <g transform="rotate(-35 12 12)">
      <rect x="1" y="9" width="9" height="6" rx="3" />
      <rect x="14" y="9" width="9" height="6" rx="3" />
      <path d="M5 12h4m6 0h4M12 5v2m-4-1 1 1.5M16 6l-1 1.5M12 17v2m-3-2.5L8 18m7-1.5 1 1.5" />
    </g>
  ),
  pages: (
    <>
      <path d="m2 8 10-5 10 5-10 5Z" />
      <path d="m2 12 10 5 10-5M2 16l10 5 10-5M9 8l4-2m-1 4 4-2" />
    </>
  ),
  questions: (
    <>
      <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
      <path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .6-1.5 1-1.5 2m0 2v.1" />
    </>
  ),
  speed: (
    <>
      <path d="M3 17a10 10 0 1 1 18 0M6 16a7 7 0 1 1 12 0" strokeDasharray="1 2" fill="none" />
      <path d="m11 13 8-5-6 7Z" />
      <circle cx="12" cy="14" r="1.5" fill="currentColor" />
    </>
  ),
  images: (
    <g transform="rotate(-10 12 12)">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 16 5-5 4 4 5-7 4 6" />
      <circle cx="8" cy="8" r="1" />
    </g>
  ),
  text: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="1.5" />
      <path d="M8 7h6m-6 3.5h8M8 14h8m-8 3.5h4" />
    </>
  ),
  reports: (
    <g transform="rotate(-12 12 12)">
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 8h16M8 17v-3m4 3v-6m4 6v-4" />
    </g>
  ),
  ads: (
    <>
      <circle cx="11" cy="13" r="9" strokeDasharray="1 2" />
      <circle cx="11" cy="13" r="6" />
      <circle cx="11" cy="13" r="2.5" />
      <path d="m11 13 8-8m-3 3V5l4-3v2h2l-3 4Z" />
    </>
  ),
};

const colors = {
  visibility: "blue",
  links: "orange",
  pages: "teal",
  questions: "violet",
  speed: "orange",
  images: "blue",
  text: "violet",
  reports: "violet",
  ads: "orange",
};

function category(title: string, report: string, connect: boolean) {
  if (connect) return /\b(ads?|paid|campaigns?)\b/i.test(title) ? "ads" : "reports";
  const subject = title + " " + report;
  if (/\b(links?|backlinks?|redirects?|404)\b/i.test(subject)) return "links";
  if (/\b(faqs?|questions?)\b/i.test(subject)) return "questions";
  if (/\b(slow|speed|performance|web vitals|lcp|cls|inp)\b/i.test(subject)) return "speed";
  if (/\b(images?|alt text)\b/i.test(subject)) return "images";
  if (/\b(meta descriptions?|snippets?|copywriting)\b/i.test(subject)) return "text";
  if (/\b(visibility|citations?|cited|share of voice)\b/i.test(subject)) return "visibility";
  return "pages";
}

export function IssueIllustration({
  title,
  report,
  connect,
}: {
  title: string;
  report: string;
  connect: boolean;
}) {
  const kind = category(title, report, connect);
  return (
    <svg
      aria-hidden="true"
      className="am-issue-illustration"
      style={{ color: `var(--am-agent-${colors[kind]})` }}
      viewBox="0 0 24 24"
      fill="currentColor"
      fillOpacity=".08"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {illustrations[kind]}
    </svg>
  );
}
