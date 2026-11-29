# AmICited Desktop

## Connect AmICited

Create a domain with New domain in the sidebar. Enter its website and optionally
a brand name. Chats under that domain use its website for local checks. Chats
without a domain remain in No domain. To connect AmICited from one of those
chats, create a domain first; the original conversation stays in No domain.

Each domain has its own AmICited connection. Choose Connect AmICited beside the
composer warning, or open Settings → Domains. Finish sign-in in your browser and
return to the app. You can cancel while waiting or paste a workspace key instead.
When another domain is connected, you can choose Use the same AmICited account
or connect a different account. Disconnect applies to the selected domain.

Local marketing tools work without an AmICited account. The disconnected warning
can be dismissed for each domain and never prevents sending a message. Hidden or
snoozed offers also suppress the warning.

Connecting gives access to free AmICited tools that use workspace credits;
welcome credits cover new accounts. A 7-day trial (card required) or eligible
paid plan unlocks the full set. Pro is EUR 120/month after the trial. A refusal
from a paid tool leaves local and free tools available.

### CMS and site files

Choose your CMS in New domain, or use Edit domain in its menu. For a Git-based
site, headless CMS or an unknown setup, you can choose a folder on this computer,
clone a Git URL, or skip site files. Cloning copies the site into the app's managed
folder area. The folder picker is available in the desktop app; the browser can
use a folder path on its connected computer. Framework detection helps identify
the site. Folders without Git history are allowed.

Connected site chats run in that folder and ask for your OK before edits. Changed
files · Review opens the diff after a turn. Publishing is your choice; the app
does not commit or push automatically. Close returns to the chat. If you close
New domain after copying a repository, reopen it to reuse that copy. With no connected files, the assistant
gives CMS instructions rather than claiming to edit the website.

To change a domain's folder, choose Create a new domain from this folder in its
menu. Existing chats keep their original folder and history. Edit domain updates
the website, brand and CMS; Settings → Domains shows which folder is connected.

## Issues

Issues lists what to fix on your websites, most important first. Open it from
the top of the sidebar or with Open issues in the command palette.

Connecting AmICited for a domain turns on its daily audit: every day at 06:00 an
agent reads all of that domain's AmICited reports and adds an issue for each
problem it finds. A report you have not connected yet becomes a Connect issue
at the top of the list. The first audit starts as soon as you connect. If the
computer was off or asleep at the audit time, it runs once when the app is open
again; on the desktop app, Settings in the audit line can open AmICited when the
computer starts. Change the time or add instructions there too.

Start opens a thread on the issue's domain where an agent does the fix. The
issue shows In progress while the agent works and Ready for review when it is
done. Mark it as done, or let the next audit confirm the fix. Dismiss hides an
issue the audit should not raise again; Restore brings it back. A new chat shows
the next issue to fix under the message box.

## AI Visibility

AI Visibility tracks how AI apps answer your prompts about a website. It shows
one website at a time; with several, pick one from the menu under the title.
Every prompt is asked in each connected AI app, from this computer's country,
once a day. Choose the time under the title to change it.

The page has three tabs:

- **AI apps** connects the apps to check. Start here.
- **Prompts** lists the tracked prompts. Choose Add prompts to paste them,
  upload a CSV, or generate them from a web page. This computer checks up to 20
  prompts a day across all workspaces.
- **Dashboard** shows share of voice, share of citation, position, and how many
  of your prompts cite you, with the top brands and domains in the answers. Pick
  Last 7 days or Last 30 days at the top right. Changes against the previous
  period show only for 7 days, because results are kept for about 30 days.
  Once there are answers, Analyze with agent opens a chat where the agent reads
  them and files Issues for what to change on the website.

Choose a prompt in the Prompts list, or in Who ranks on your prompts on the
Dashboard, to open its own page. It shows that prompt's numbers for the chosen
period, a day-by-day grid of each AI app's result, the brands and domains its
answers name, and each app's latest answer with its sources. Brands appear only
when the answers name other brands. You can edit or delete the prompt there.

Run and watch checks today's prompts now and shows the check while it runs.
Hiding the window does not stop the check. When an ask fails, Report on GitHub
opens a prefilled bug report in your browser for you to review and submit. It
names the AI apps and errors, not your website or prompts.

### Connect the AI apps

Connect the apps one at a time: choose Verify, and AmICited asks the app a
question in its browser while you watch. The app shows Connected once AmICited
has read an answer. Gemini and Google AI Overviews are checked separately but
share one Google sign-in. Google AI Overviews counts as connected even when
Google shows no overview for the question. Google AI Mode is not offered for
now. Choose Skip for an app you do not want, and Finish to skip the rest. A
skipped app can be verified later, and Re-verify repeats a check.

If the app asks you to sign in or solve a CAPTCHA, do it in the browser that
opens below. The check continues by itself once you are through; Continue
retries it at any time. A failed check files an issue; choose Retry to check
again.
