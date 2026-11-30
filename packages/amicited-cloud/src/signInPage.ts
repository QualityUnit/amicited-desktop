import { PRODUCT_NAME, PRODUCT_SHORT_NAME, PUBLISHER_NAME } from "@amicited/identity";

type SignInResult =
  | { kind: "success" }
  | { kind: "failed"; description: string; code?: string }
  | { kind: "invalid" };

const HEADLINES = {
  success: "You're signed in",
  failed: "Sign-in didn't finish",
  invalid: "This sign-in link is no longer valid",
};

const INSTRUCTIONS = {
  success: `Return to ${PRODUCT_NAME}. You can close this tab.`,
  failed: `Return to ${PRODUCT_NAME} to try again. You can close this tab.`,
  invalid: `Start the sign-in again from ${PRODUCT_NAME}. You can close this tab.`,
};

const MASCOT_EYES = {
  happy: `<path d="M9.8 12.7q2.2 -3 4.4 0" stroke="black" stroke-width="1.8" stroke-linecap="round" fill="none"/>
           <path d="M18.8 12.7q2.2 -3 4.4 0" stroke="black" stroke-width="1.8" stroke-linecap="round" fill="none"/>`,
  sad: `<path d="M9.8 11.2q2.2 3 4.4 0" stroke="black" stroke-width="1.8" stroke-linecap="round" fill="none"/>
        <path d="M18.8 11.2q2.2 3 4.4 0" stroke="black" stroke-width="1.8" stroke-linecap="round" fill="none"/>`,
  neutral: `<circle cx="12" cy="11.5" r="2.1" fill="black"/>
            <circle cx="21" cy="11.5" r="2.1" fill="black"/>`,
};

function mascot(expression: keyof typeof MASCOT_EYES, size: number) {
  const mask = `mascot-${expression}`;
  const lastBar = "M24 25v-8.5";
  return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">
    <defs>
      <mask id="${mask}">
        <rect width="32" height="32" fill="white"/>
        <path d="M9 25v-2.125M14 25v-4.25M19 25v-6.375${expression === "sad" ? "" : lastBar}" stroke="black" stroke-width="3" stroke-linecap="round"/>
        ${MASCOT_EYES[expression]}
      </mask>
    </defs>
    <rect width="32" height="32" rx="9" fill="currentColor" mask="url(#${mask})"/>
    ${expression === "sad" ? `<path d="${lastBar}" stroke="var(--err-bar)" stroke-width="3" stroke-linecap="round"/>` : ""}
  </svg>`;
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderSignInPage(result: SignInResult) {
  const headline = escapeHtml(HEADLINES[result.kind]);
  const success = result.kind === "success";
  const description =
    result.kind === "failed"
      ? `<div class="error-details">
          ${result.code ? `<code class="error-code">${escapeHtml(result.code)}</code>` : ""}
          <p class="description">${escapeHtml(result.description)}</p>
        </div>`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${headline} · ${escapeHtml(PRODUCT_NAME)}</title>
  <style>
    :root {
      --bg: #FAFAFB;
      --text: #18181B;
      --muted: #71717A;
      --mascot: #18181B;
      --ok: #059669;
      --ok-halo: #D1FAE5;
      --err: #DC2626;
      --err-bar: #DC2626;
      --err-halo: #FEE2E2;
      --err-box-bg: #FEF2F2;
      --err-box-border: #FECACA;
      --err-box-text: #991B1B;
      --err-chip-bg: #FEE2E2;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #000;
        --text: #F1F3F7;
        --muted: #A3A3A3;
        --mascot: #F1F3F7;
        --ok-halo: rgba(16, 185, 129, .18);
        --err-bar: #EF4444;
        --err-halo: rgba(239, 68, 68, .18);
        --err-box-bg: rgba(239, 68, 68, .12);
        --err-box-border: rgba(239, 68, 68, .28);
        --err-box-text: #FCA5A5;
        --err-chip-bg: rgba(239, 68, 68, .18);
      }
    }
    body {
      min-height: 100vh;
      min-height: 100dvh;
      margin: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg);
      color: var(--text);
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    main {
      flex: 1 0 auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px 24px 8px;
      text-align: center;
    }
    svg {
      display: block;
      color: var(--mascot);
    }
    .halo {
      width: 168px;
      height: 168px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--err-halo);
    }
    .success .halo { background: var(--ok-halo); }
    .mascot {
      position: relative;
      width: 120px;
      height: 120px;
    }
    .mascot > svg {
      width: 100%;
      height: 100%;
    }
    .badge {
      position: absolute;
      right: -12px;
      bottom: -12px;
      width: 36px;
      height: 36px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--err);
      box-shadow: 0 0 0 4px var(--bg);
    }
    .success .badge { background: var(--ok); }
    h1 {
      margin: 24px 0 0;
      font-size: 34px;
      line-height: 40px;
      font-weight: 600;
      letter-spacing: -0.025em;
    }
    .instructions {
      margin: 10px 0 0;
      font-size: 15px;
      line-height: 22px;
      color: var(--muted);
    }
    .error-details {
      box-sizing: border-box;
      width: 100%;
      max-width: 440px;
      margin: 18px 0 0;
      padding: 12px 16px 14px;
      border: 1px solid var(--err-box-border);
      border-radius: 12px;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      background: var(--err-box-bg);
      color: var(--err-box-text);
      text-align: left;
      overflow-wrap: anywhere;
    }
    .error-code {
      padding: 0 7px;
      border-radius: 6px;
      background: var(--err-chip-bg);
      font: 11.5px/18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .description {
      margin: 0;
      font-size: 14px;
      line-height: 20px;
      white-space: pre-wrap;
    }
    .error-code + .description { margin-top: 8px; }
    footer {
      flex: none;
      height: 48px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      font-size: 12px;
      line-height: 16px;
      color: var(--muted);
    }
    footer strong {
      font-weight: 600;
      color: var(--text);
    }
    @media (max-width: 480px) {
      .halo { width: 136px; height: 136px; }
      .mascot { width: 96px; height: 96px; }
      h1 { font-size: 28px; line-height: 34px; }
    }
  </style>
</head>
<body>
  <main class="${result.kind}">
    <div class="halo">
      <div class="mascot">
        ${mascot(success ? "happy" : "sad", 120)}
        <span class="badge">
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path d="${success ? "M5 10.5l3.2 3.2L15 6.8" : "M6 6l8 8M14 6l-8 8"}" stroke="white" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
          </svg>
        </span>
      </div>
    </div>
    <h1>${headline}</h1>
    ${description}
    <p class="instructions">${escapeHtml(INSTRUCTIONS[result.kind])}</p>
  </main>
  <footer>
    ${mascot("neutral", 16)}
    <span><strong>${escapeHtml(PRODUCT_SHORT_NAME)}</strong> Desktop · by ${escapeHtml(PUBLISHER_NAME)}</span>
  </footer>
</body>
</html>`;
}
