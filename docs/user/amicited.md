# AmICited Desktop

## Connect AmICited

Open the filter beside Search and choose **Add domain or project**. The sidebar
covers the domains of every workspace you signed in to, so there is nothing to
switch. Pick the workspace,
then pick one of its domains from the list. Choose **New domain** under the list
only when the website isn't in AmICited yet. Every domain lives in AmICited; if
the workspace has reached its plan limit, you can still pick an existing domain
or another workspace. **View plans** opens the subscription page. An older
domain from this computer is added to AmICited the next time you save it in
**Edit domain**.

Chats under a domain use its website for checks. Chats without a domain stay in
**No domain**. You can dismiss cloud connection prompts and keep chatting.

## Run your first checks

During setup, choose a website and review the prompts you want to check. You
can edit suggestions or add your own. If AmICited asks how you found us,
choose an answer. Your phone number is optional.

**Start checks and audit** runs the selected prompts once in the cloud. Cloud
checks can use workspace credits. Once AmICited accepts the checks, Desktop
starts an agent audit and schedules daily audits for a new website. Manage the
schedule in **Issues → Audits**. If the agent can't start, **Retry audit** keeps
the cloud checks you already started.

Choose **Use free local tracking** to check prompts on this computer instead.
Select the AI apps you want to use, then choose when to run the first check.

## Check MCP connections

Open **Settings → Tools** to see which MCP servers your ChatGPT or Claude chats
can use. An orange dot on Settings means a server needs attention. Select the
warning to find the affected chat. Choose **Sign in** if prompted, complete
sign-in in your browser, then choose **Check again**. For a startup failure,
check the server’s configuration before retrying.

A server under **Not checked** has no live status yet. Start a chat with that
assistant in the project that uses the server. Opening Settings alone does
not start programs from your projects.

## Work with many domains

The sidebar lists domains you pinned, domains with open chats, and the last few
that went quiet. The rest are under **More domains**. Right-click a domain to
pin it. Search finds every domain by name or brand. The filter beside Search
narrows the sidebar to the domains you pick; Shift-click picks several. A line
under Search says when a chat in any domain needs you, even while filtered.

## Plans and access

Connecting gives access to free AmICited tools that use workspace credits;
welcome credits cover new accounts. A 7-day trial (card required) or eligible
paid plan unlocks the full set. Pro is EUR 120/month after the trial. A refusal
from a paid tool leaves local and free tools available. Workspaces that already
have a plan or trial are never offered the trial again: when a website nears its
plan's prompt limit, the app suggests the plan that fits instead.

Agents read the website's Brand Book in AmICited before they write, and follow
its voice, words to avoid and allowed claims.

### CMS and site files

AmICited reads the website's homepage to detect its platform, such as WordPress
or Webflow. Choose **Change** if the guess is wrong.

Sites built from code (Git-based, headless, or not detected) show **Connect
site files** on the domain's home. Pick a folder in Desktop, enter a path on the
connected computer from the browser, or copy a repository from a Git URL.
Folders without Git history are supported. You can keep working without site
files.

Connected site chats run in that folder and ask for your OK before edits.
**Changed files → Review** opens the diff after a turn. You choose when to
commit, push, and publish. If you close **Edit domain** after copying a
repository, reopen it to reuse that copy. Without connected files, the assistant
can guide you through edits in your CMS.

To change or remove the folder, open **Edit domain** from the domain menu.
New chats use the folder you save. Existing chats keep their original working
directories and history. **Settings → Domains** shows the folder for new chats.

## Issues

Issues lists what to fix on your websites, most important first. Open it from
the top of the sidebar or with Open issues in the command palette.

After setup, a short tour shows Issues, website audits and your chats.

Use **Switch domain** to see a single website or all domains. Open **Audits**
to manage daily checks. If there are no issues yet, the audit controls appear
directly on the page.

An agent audits your website, reads the connected reports and adds what it finds.
Use Run audit now to start one right away, and Watch the audit to follow it
while it runs. Cloud checks can use workspace credits. Audits follow your AmICited
confirmation settings. If a request needs approval, open the audit chat to
review it. Unanswered requests expire after ten minutes. Turn off the daily audit
or change its time in the audit's Settings.

Select an issue title to review the finding in the right drawer. In list view,
use the arrows to move between issues. Press Escape to return to the list.
The drawer’s **Issue actions** menu includes **Mark as done** and **Dismiss**.

**Fix it** starts a new chat for the issue’s website and sends the finding to
your assistant. If no assistant is ready, choose one and send the draft.
Open an issue and choose **Fix with instructions** to review the request and
add your own directions before sending. For a disconnected report, choose
**Domain settings** to connect it in your browser. Review changes shows what
visitors would see, along with available preview and file changes. Marking an
issue done or settling its chat records the decision. Use Dismiss to hide a
finding and Restore to bring it back.

## Partner link scans

In **Settings → Background workers**, choose **Personal tasks** and **Partner
link scans** to find external links for your workspace. New personal results
stay in your workspace and take effect after validation. Previously published
links remain available to other workspaces. Personal scans already awaiting
verification at the time of the upgrade follow the previous sharing policy.
Turn off **Partner link scans** to stop future scans on this computer.

To help other workspaces, opt in to **Community tasks**. Eligible paid
partner scans earn 0.001 credits per page. Independent checks are unpaid.
AmICited initially audits each paid community result. After 20 consecutive
clean checks, the audit rate falls to 5%, then to 1% after 100 clean checks.
A confirmed mismatch resets the clean streak.

If a security review pauses your workers, this account stops processing and
sending results across workspaces. Once the restriction is lifted, choose
**Start workers** to resume and send any remaining valid results.

## AI Visibility

Choose **Open AI visibility** in the command palette to see how AI apps answer
your prompts. To switch websites, use the menu under the title.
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
