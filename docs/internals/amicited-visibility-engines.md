# AmICited visibility engines and the user's browser

AmICited checks AI answers (Perplexity, ChatGPT, Gemini, Google AI Overviews and AI Mode)
from the user's own computer, once a day, with their own sign-ins: in AmICited's built-in
browser by default, or in the browser they already use through the AmICited Connector. The engine code is in `packages/amicited-visibility`; the server side is in
`apps/server/src/amicited/browser` and `Tracking.ts`; the extension is `apps/amicited-connector`.

## Why a companion extension

To use the user's default browser with their real profile, these do not work:

- **Remote debugging of the real profile.** Chrome 136+ ignores `--remote-debugging-port` and
  `--remote-debugging-pipe` on the default user data directory. Chrome 144's
  `chrome://inspect` toggle asks for consent on every connection, so it cannot run unattended.
  Firefox only starts its remote agent at launch, so it cannot attach to a running browser,
  and remote control sets `navigator.webdriver`, which bot checks look for.
- **Copying the profile.** Cookies are encrypted with OS keys (and app-bound on Windows),
  Google binds session cookies to the device (DBSC), and rotating refresh tokens make a
  copy sign the user out of one side.
- **`--load-extension`** is ignored by branded Chrome since 137.

So a user who wants that installs the AmICited Connector from the Chrome Web Store (Chrome, Edge, Brave,
Arc, Vivaldi, Opera) or addons.mozilla.org (Firefox). It works whether the browser is already
open or not, needs no restart, and runs in an ordinary tab with no automation flags.

The extension dials a loopback WebSocket, `ws://127.0.0.1:47615/connector`
(`AMICITED_BROWSER_BRIDGE_PORT` overrides the app side). The bridge accepts only
`chrome-extension:`, `moz-extension:` and `safari-web-extension:` origins, which web pages
cannot forge. Any local process can hold the port, though, including another OS user's, and
any installed extension can send an extension origin, so both ends prove a pairing secret
with an HMAC over fresh nonces before either trusts the other. The app keeps the secret in
its secret store. To pair, it opens the default browser on its landing page with a one-time
code in the fragment, when the user chooses the connector and when it relaunches the browser
for one. The extension proves that code once and the app's welcome hands it the secret. Any
page can open a landing URL, and a fake app can refuse a good secret, so an extension that
has a secret never pairs again; reinstalling it pairs it with another AmICited. Even then the extension
opens and navigates only its own tabs, and only to `about:blank` or the hosts in `sites.ts`.
A loopback socket was chosen over native messaging because it needs no per-browser host
manifest or registry entry and works from snap and flatpak browsers.

## Trade-offs to keep in mind

- **Store policy forbids remote code.** The extension can only run page scripts it ships.
  Engines put in-page code in `pageScript(name, fn)` functions; Playwright evaluates the same
  function, and the extension runs its bundled copy by name. A new or changed script needs
  an extension release, and the bridge refuses scripts the connected extension lacks. Selector
  changes need only an app release. This narrows the specification's "adapters updated over
  the air".
- **Page scripts are self-contained.** Both drivers serialise them, so they cannot use outer
  variables. The server has no DOM types, so scripts use `PageWindow` from `page.ts`.
- **Input is synthetic in the extension.** Text goes in through `execCommand("insertText")`,
  which editors accept as trusted, but Enter and clicks are untrusted events. Prefer a
  submit button selector or a URL that carries the prompt.
- **Background lifetime.** The Chromium build is MV3: a 20-second ping keeps the service worker
  alive while connected, and an alarm reconnects every 30 seconds. The Firefox build is MV2
  with a persistent background page.
- **Visible windows.** Checks run in an unfocused window that the extension owns. It reuses
  that window between asks and closes it after a minute idle, so the user's tabs are never
  touched.

## Choosing the browser

`BrowserSessions` picks a driver for every page. By default it is the AmICited browser, the
`connections` browser profile:

- **With the desktop app**, sign-in opens a server tab in that profile, which the app renders
  as a webview in the profile's persistent partition; Connect shows it in the dialog. Run and
  watch uses that same tab path with a separate preview session for each website. Background
  checks ask the desktop for a hidden window in the same partition (`openHidden` on the desktop
  browser channel, `HiddenBrowserTabs` in the desktop app) and drive it over the CDP relay,
  one window per ask. Sign-in and checks therefore share cookies, storage and the profile's
  user agent (Electron's, without its `Electron/` token; see ChatGPT), and need no Chromium
  sandbox on the host. The desktop closes a hidden window its
  server never closed after 15 minutes.
- **Without it** (a headless or remote server), both use Playwright's Chromium with the
  `connections` profile directory, and the Connect dialog streams the page.

The user can instead choose their own browser in Connections (advanced), for a site that
refuses sign-in inside an embedded browser. The choice is saved in `amicited-browser.json`.
Then every page goes through the connector: the connected one, or, if a check has run through
the connector in the default browser's family, the app opens the default browser on the
bridge's landing page and waits up to 45 seconds. A chosen connector that does not connect
fails the ask rather than falling back to other sign-ins.

The default browser comes from `xdg-settings` on Linux, the LaunchServices handlers on macOS,
and the `UserChoiceLatest` or `UserChoice` ProgId on Windows. Safari has no connector:
its extensions ship only inside a signed macOS app, and `safaridriver` cannot use the user's
profile. Disconnecting a site clears its cookies only in the AmICited browser; the app never
signs the user out of their own browser.

## Engines that need a sign-in

`VisibilityEngine.requiresLogin` decides whether tracking an engine waits for the user to
connect its site. Engines that answer signed out are on by default; the rest stay off until
their site is connected (`availableEngines` in `@amicited/cloud-client/tracking`, used by
onboarding and new tracking configs). Connections reads a site's sign-in through its engine's
`probe`, so Connect and runs agree on what "signed in" means. Perplexity needs a sign-in:
signed-out asks get "Sign up and repeat your request." instead of an answer, and the engine
reports that as `logged_out` rather than scoring it.

## Verified apps

An AI app is verified on this computer once its engine has run a test prompt in a visible
tab and read an answer. Google AI Mode is not offered: `supportedEngines` in
`@amicited/cloud-client/tracking` leaves it out of both the AI apps list and tracking, since
its engine cannot ask on Google's changed page. Checks are keyed by engine, not by
connection: Gemini, Google AI Mode and Google AI Overviews share the `google` sign-in but are three apps with three engines, so
each has its own check (`Connection.verifications[engine]` on its site's row, started by
`amicited.connections.verify` and stopped by `stopVerify`) and its own tab
(`ConnectionVerification.tabId`; the row's `tabId` is Connect's). That is stricter than
`ConnectionStatus`, which only reads sign-in markers. A check that hits a sign-in wall, a
CAPTCHA or any other failure keeps its tab open, because the fix happens on that live page;
the next check picks the sign-in up from the shared browser profile. Those tabs live outside
`BrowserConnections.pending`, which the 2-second sign-in loop finishes and closes. Checks of
one site run one at a time, but a stopped check's open tab does not hold up the next.
Verification asks do not use the daily prompt budget, and a check still running at shutdown
restores as stopped. A check runs in the browser tracking will use: with the connector chosen
it runs there, so the app shows no live page for it. A check waiting for the user is retried
by the same 2-second loop once an open page of its site reads as signed in or past the
challenge, one automatic retry per stop, so a site that keeps refusing is not asked in a loop.

AI Overviews shows no overview for many queries, and its engine reads that as an empty answer
(`timing.answerOptional`), so an empty answer verifies it; for every other app an empty answer
fails the check. A stop files the site's `tracking:connection:<site>` Issue, titled with the
app's name, since signing in is the fix for all of the site's apps. A pass closes it only when
no other app of that site is still stopped.

## Runs

`Tracking` asks in prompt-major order, so consecutive asks go to different sites. It waits
3 to 8 seconds between asks and at least 15 seconds between asks to the same site, and runs
one ask at a time. A failed ask is retried once after 20 to 40 seconds. A CAPTCHA or sign-in
wall stops that site for the rest of the run and raises a Connections Issue; two failed asks
in a row also stop the site. A run never loops on a site that needs the user.

Each prompt runs once per day per engine at `TrackingConfig.time`. A slot missed while the
computer was off or asleep runs once on the next tick, and older missed slots are recorded
as missed. Runs are persisted before they start, so a day never runs twice.

## ChatGPT

- **Two front ends.** Signed-out visitors get a server-rendered page (`li[data-message-role]`,
  citation pills are buttons without URLs); signed-in accounts get the React app
  (`[data-message-author-role]`, pills are links). The engine's page scripts read both. The
  signed-out page keeps each answer's markdown, with every citation URL in order, in a hidden
  `conversationState` input, which is filled a few seconds after `data-message-complete`.
- **Titles need clicks.** The signed-out Sources panel lists only each pill's first source, so
  the engine opens every pill and the Sources panel and reads the titles they show.
- **Prompt in the URL.** `https://chatgpt.com/?temporary-chat=true&q=…` opens a fresh chat and
  sends the prompt, with no synthetic typing; prompts over 1,500 characters are typed.
  `temporary-chat` keeps checks out of a signed-in user's history and is ignored signed out,
  where no history is kept. Nothing is deleted afterwards.
- **No `Electron/` token.** Signed out, `sentinel/chat-requirements/prepare` answers 401 to a
  user agent containing `Electron/`, and the page shows "Unable to connect" or "Chat stopped
  unexpectedly". `apps/desktop/src/amicited/ConnectionsUserAgent.ts` drops that token for the
  `connections` session only, on the session so headers, `navigator.userAgent`, frames and
  workers agree; a per-target CDP override would leave them disagreeing.
- **Search is ChatGPT's choice.** The engine does not force web search, so the answer is the
  one the user would get; `webSearch` records whether ChatGPT searched (the "Searching the
  web" phase, citation pills or a Sources button).

## Google Search and AI Overviews

`google_overviews` opens `/search?q=…&gl=<country>` and records the AI Overview and the first
page of organic results from the same page (`VisibilityResult.search`). Things the page hides:

- **Links are opaque.** Organic results and overview citations link through
  `/goto?url=<token>`, not to the page. Citation URLs come from the JSON Google embeds in
  `<!--…|||[…]-->` comments beside each citation; organic results carry no full URL anywhere,
  so they are recorded by their displayed site. Interpreting that data happens in the app, not
  in the page script, so it can change without a connector release.
- **The overview is collapsed** behind a "Show more" control, but its text is already in the
  DOM; the engine expands it anyway and reads computed visibility, not `aria-hidden`.
- **Consent.** The cookie dialog over the results is left alone. Google's full-page consent
  screen is answered with "Reject all", the choice that shares the least; if that fails, the
  run stops as blocked. The connector needs `consent.google.com` for this.
- **Formulas** render as images and SVG; their text is the LaTeX in `data-xpm-latex`.
- **Fixtures** in `engines/fixtures` are what `readGoogleSearch` returned on real pages in
  Firefox, with session ids and opaque tokens scrubbed. The in-page half was proven by running
  checks through the connector.

## Gemini

- **Signed out usually works.** Gemini answers signed-out visitors at `/app` with sources, so
  `requiresLogin` is false. Some browsers get a welcome page instead ("Chat with Gemini",
  `landing-page-variant-a`), signed out or even signed in: Gemini moves `/app` to `/` on the
  client, and its button only pushes `/app` to be moved back. The engine stops there as
  `logged_out` so the check waits for the user, and `probe` reads it as signed out. A redirect to `accounts.google.com` or `consent.google.com` also stops the
  check with a sign-in message; the connector cannot run scripts on `accounts.google.com`.
- **Consent comes late.** Until a browser has answered Google's consent (the `SOCS` cookie),
  Gemini opens the dialog a few seconds after loading, over the prompt box. Signed out, the
  engine waits up to 10 seconds for it and answers "Reject all" before typing.
- **Sources hide behind chips.** Inline citation chips carry no URLs; each opens a popover of
  source cards on a keyboard Enter (untrusted clicks do nothing). The engine opens every chip
  right after the answer settles, because Gemini removes the chips about 25 seconds later.
- **Errors look like answers.** Gemini reports failures as a short reply ("Sorry, something
  went wrong"), so a short reply with no sources that matches those phrases is a failure.
- **History.** Every check opens a new chat; signed-out chats are not kept. Signed in, the
  engine switches to a temporary chat when that control is present and confirms it took
  effect; otherwise the chat stays in Recent chats. Nothing is deleted afterwards.
