# AmICited Desktop

## Connect AmICited

Open **New domain** in the sidebar. The form shows your active AmICited workspace.
Choose a domain already tracked there, or create a cloud domain by entering its
website and brand name. If your workspace has reached its plan limit, you can
still link an existing domain or add a local-only domain. **View plans** opens
the subscription page. To connect a local-only domain later, open **Edit domain**
and select **Sync this domain with AmICited cloud**.

Chats under a domain use its website for checks. Chats without a domain stay in
**No domain**. You can dismiss cloud connection prompts and keep chatting.

Connecting gives access to free AmICited tools that use workspace credits;
welcome credits cover new accounts. A 7-day trial (card required) or eligible
paid plan unlocks the full set. Pro is EUR 120/month after the trial. A refusal
from a paid tool leaves local and free tools available. Workspaces that already
have a plan or trial are never offered the trial again: when a website nears its
plan's prompt limit, the app suggests the plan that fits instead.

Agents read the website's Brand Book in AmICited before they write, and follow
its voice, words to avoid and allowed claims. Without a Brand Book they use the
brand profile saved in the website's settings.

### CMS and site files

After choosing a website during onboarding, open **Site files** to connect
them. **New domain** and **Edit domain** offer the same folder and Git
options. Pick a folder in Desktop, enter a path on the connected computer from
the browser, or copy a repository from a Git URL. You can also continue without
site files. Folders without Git history are supported.

Connected site chats run in that folder and ask for your OK before edits.
**Changed files → Review** opens the diff after a turn. You choose when to
commit, push, and publish. If you close **New domain** after copying a repository,
reopen it to reuse that copy. Without connected files, the assistant can guide
you through edits in your CMS.

To change or detach the folder, open **Edit domain** from the domain menu, then
**Site files**.
New chats use the folder you save. Existing chats keep their original working
directories and history. **Settings → Domains** shows the folder for new chats.

## Issues

Issues lists what to fix on your websites, most important first. Open it from
the top of the sidebar or with Open issues in the command palette.

After setup, a short tour shows Issues, AI Visibility and your chats.

Run a free local website audit during setup or from Issues. The saved result
shows what was checked and lets you add individual findings to Issues.

Daily AmICited audits are available through cloud setup and in Issues. An
assistant reads the connected reports and adds what it finds. Cloud checks can
use workspace credits. Turn off the daily audit or change its time in the
audit's Settings.

Start fix opens a chat with the finding's evidence. Review changes shows what
visitors would see, along with available preview and file changes. Use Recheck
on a local audit issue to verify the finding against the public website.
Marking an issue done or settling its chat records the decision. Use Dismiss
to hide a finding and Restore to bring it back.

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
- **Dashboard** opens the website's AmICited dashboard in your browser, with
  share of voice over time, competitors and cited domains. It also lists the
  checks this computer ran. Once there are answers, Analyze with agent opens a
  chat where the agent reads them and files Issues for what to change on the
  website.

Answers sync to AmICited as soon as a check finishes, and the app retries every
minute until they arrive. The line under the tabs says when they last synced.

Choose a prompt in the Prompts list to open its own page. It links to the
prompt's history in AmICited and shows each app's latest answer with its
sources. You can edit or delete the prompt there.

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
