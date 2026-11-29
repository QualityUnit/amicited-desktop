# Marketer design

The marketer UI follows T3 Code’s design system. AmICited supplies the name and
mark; it does not supply a second theme. Fonts, colours, control variants, radii,
spacing and light/dark surfaces come from T3, including its near-black dark theme.
The product has no developer mode and no switch for one. The upstream T3
presentation stays in the code so weekly merges and upstream tests keep working;
tests and capture scripts select it with the `amicited.developer-surface` local
storage key. This narrows the specification, which hides developer features by
role instead of removing the way in.

## One look

A marketer screen answers one question at a glance. The rules that keep it so:

- Show the current value, hide the editor. A choice the user rarely changes is a
  collapsed row that names its value (`Platform · WordPress`); the option grid,
  picker or form opens in place, one section at a time.
- A dialog shows at most a handful of controls when it opens. If it scrolls
  before the user has touched anything, split it into sections behind the side
  navigation described below.
- Settings are one column of titled `SettingsSection` groups made of
  `SettingsRow`s: title, one line of description, one control. No free-floating
  buttons, paragraphs or cards inside cards, and nothing listed twice.
- Read-only facts are text, never a disabled or read-only input.
- Secondary and destructive actions live in the row's `⋯` menu. Explanations of
  consequences belong in the confirmation dialog, not on the page.
- A hint appears only when it tells the user something the field does not
  already show.

Marketer navigation reuses T3’s sidebar brand chrome and search row. Chat history
uses shell summaries, preserving rename, archive, restore and confirmed deletion
without loading each conversation. Footer destinations use quiet icon controls.
Marketer projects are domains: T3-managed folders hold their files, and collapsible domain headers group their chats. Developer controls stay in developer mode.

The upstream breadcrumb, draft heading, composer and transcript supply the chat.
Website and subscription controls and four quiet starter suggestions sit below
the composer. Once a new chat's website has an answered AI visibility check, the
draft heading gives way to that check: the assistant's mark, whose bars are the
per-assistant results, beside the overall count, linking to AI Visibility. There
is no per-assistant list. Nothing about visibility sits under the
composer. Marketing checks use expandable T3 work rows, compact summaries
and links to the full result. Approval uses T3’s work row and permission actions
with plain-language copy. Errors and coverage limitations remain explicit.

The four-bar mark is the assistant's status. It stands beside the existing status
word, never instead of it: its working shape on Working rows, the live chat row
and pending marketing checks, and the logo with its last bar in the warning
colour wherever the assistant needs an OK. At 18px and above it has a face: two
eyes that follow the status, with the bars as its mouth. Below that it has no
face and keeps the status's bar shape. Only the working shape moves: its bars
rise and fall in a slow wave, paused off screen and still for reduced motion.
Every other state is still. On the AI Visibility row the bars are the same
per-assistant results as the new-chat summary.

A scheduled agent is that face made its own: a tile in one of eight agent
colours (never red or amber, which belong to Failed and Needs your OK) with its
own bar shape as the mouth, and eyes that follow its latest run. Status colours
in the run strip stay semantic and never take the agent's colour.

Secondary pages render T3 SettingsGroup and SettingsRow through the UI adapter.
Categories use T3 ToggleGroup; disclosures use Collapsible and WorkLogButton.
The composer context is a portal into ContextStrip outside the painted Host.
Only the work row carries the check title, domain, score and status; expanded
content carries coverage, findings and actions. Numbers
use the interface font with tabular numerals. The inline AmICited offer keeps
the existing first-win gate, session frequency, snooze and hiding preferences;
the first free local audit is available after choosing a website in a signed-in workspace.

New domain and Edit domain use the native dialog laid out like T3's Settings
window: a side navigation built from the same sidebar menu rows, a breadcrumb
title bar, and one section per pane (General, Platform with the CMS logo radio
grid, Site files and, when editing, Chat defaults). Any new dialog with sections
uses this layout. The onboarding form has no room for it and keeps Platform and
Site files as collapsed rows that show their current value. Git-based,
headless and unknown sites offer optional site files. Folder selection reports
framework detection and explains missing Git history without blocking use.
CMS and folder status appear in domain headers and Settings → Domains. The
compact Changed files · Review action opens T3's existing diff view.

Thread navigation shares T3's resizable sidebar and saved width. Active chats
stay in their domain folders; Working, Settled and Snoozed use T3's shelves and
lifecycle commands. Linked pull requests and the thread's machine, folder and
branch use T3's row metadata and thread details card.
