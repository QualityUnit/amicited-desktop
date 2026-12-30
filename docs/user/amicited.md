# AmICited Desktop

## Connect AmICited

Open the filter beside Search and choose **Add domain or project**. The sidebar
covers the domains of every workspace you signed in to, so there is nothing to
switch. Pick the workspace,
then pick one of its domains from the list. Choose **New domain** under the list
only when the website isn't in AmICited yet. An empty Free workspace can
start monitoring on this computer. If your workspace has reached its plan
limit, you can still pick an existing domain or another workspace. **View plans** opens the subscription page. An older
domain from this computer is added to AmICited the next time you save it in
**Edit domain**.

Chats under a domain use its website for checks. Chats without a domain stay in
**No domain**. You can dismiss cloud connection prompts and keep chatting.

New chats, scheduled agents and website audits use the project's default
[permission mode](./permission-modes.md). The initial default is **Full access**.
Agents can run commands, edit files and use AmICited credits without asking.
Choose **Ask before acting** under **Permissions** in the model picker to
supervise a chat. Existing chats and schedules keep their saved permissions.

## Run your first checks

Setup starts by asking for your AI assistant. Install or sign in to Claude or
ChatGPT, then continue. AmICited runs chats and website audits on that
subscription, so setup can't continue until one is connected. It becomes your
default assistant; you can change it later in **Settings → AI assistant**. This
choice doesn't affect which AI apps you monitor.

Next, choose a website and review the prompts you want to check. You
can edit suggestions or add your own. If AmICited asks how you found us,
choose an answer. Your phone number is optional.

**Start checks and audit** runs your prompts once in the cloud, then starts
a website audit and schedules daily audits for a new website. The cloud checks
can use workspace credits.

Manage the audit schedule in **Issues → Audits**. If the agent can't start,
you can **Retry audit** without repeating the cloud checks, or finish setup
without an audit.

After the one-time cloud check is scheduled, the AI Visibility tour offers
**Set up free monitoring**. Sign in to ChatGPT, Perplexity or Claude to
include them. Monitoring uses each app’s website, so even if ChatGPT is your
default assistant, you need to sign in to its website separately. Gemini and
Google AI Overviews can run as guests or share one Google sign-in.
If a session expires, choose **Sign in** on the AI Visibility dashboard.
Desktop retries the missing checks after you reconnect.

Open **Connections → AI Visibility settings** to manage sign-ins, check which
websites use each app or change the browser that runs your checks. You can
also open these settings from the AI Visibility dashboard.

Review the apps and prompts you want to monitor daily. Desktop uses this
computer’s location, which can differ from your cloud target country. Keep Desktop open to run checks and upload
answers to the same AmICited dashboard. You can also set this up later from
**AI Visibility → Local prompts**.

## Check MCP connections

Open **Settings → Tools** to see which MCP servers your ChatGPT or Claude chats
can use. An orange dot on Settings means a server needs attention. Select the
warning to find the affected chat. Choose **Sign in** if prompted, complete
sign-in in your browser, then choose **Check again**. For a startup failure,
check the server’s configuration before retrying.

A server under **Not checked** has no live status yet. Start a chat with that
assistant in the project that uses the server. Opening Settings alone does
not start programs from your projects.

## Schedule a LinkedIn post or article

In Desktop, open **Connections** using the plug icon next to **Settings** at the
bottom of the sidebar. Choose **LinkedIn** to manage accounts and schedules.

An owner or administrator can also reserve accounts under **Content → LinkedIn
accounts** in AmICited Cloud. The person who reserved the account must finish
setup in Desktop within 15 minutes or reserve it again. Trial includes one
account and Starter includes 20 across the subscription’s workspaces.

On Starter, manage accounts in Connections or the Cloud dashboard and use
Desktop’s local agent to prepare and schedule posts. Cloud MCP directory tools
use workspace credits. They’re available during a trial and on Pro and higher
plans.

Have each member sign in to their own window and confirm their identity and
consent. Desktop keeps the sessions separate. The web client opens the active
browser session, so check the signed-in profile every time. Keep passwords,
cookies and sign-in codes out of chat.

Confirm the member’s LinkedIn name and profile photo. For assisted accounts,
enter the name and choose a photo. An authorized sign-in offers the name and
photo LinkedIn returns. You can use initials instead. Cloud keeps the confirmed
name and a small thumbnail so you can recognize the member when Desktop is
offline. Use **Reconnect** to update a photo or confirm an older account.

Choose **New post** beside the author, or ask your project’s agent to prepare
a post for a named member, date and time zone. Review the content, author and
time in Desktop. The agent can propose changes and request review. Every
change needs your approval.

For assisted publishing, approve the handoff while the member is available.
Check the profile on LinkedIn, paste the content, add any images and use
LinkedIn’s clock to set the time. For a native article, choose **Write
article**. Verify the draft or schedule on LinkedIn and record the result in
Desktop. A scheduled item stays on LinkedIn if you close Desktop or pause the
account. Change or cancel it on LinkedIn.

If an authorized app offers automatic delivery for feed posts, keep Desktop
awake and signed in to that workspace at the scheduled time. Cloud checks the
account and activity limits before issuing a task. If the result is uncertain,
check LinkedIn before retrying. Desktop keeps the publishing queue,
article images and member sign-ins local. Anything you type in chat also goes to your chosen
AI provider.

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

Connected site chats run in that folder using the chat’s permission mode.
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

After you set up daily AI checks or choose **Maybe later**, the tour shows you
where to run a website audit. Choose **Open Issues** to see the audit controls
or **Next** to find the **New chat** button beside your website.

Use **Switch domain** to see a single website or all domains. Open **Audits**
to manage daily checks. If there are no issues yet, the audit controls appear
directly on the page.

An agent audits your website, reads the connected reports and adds what it finds.
Use Run audit now to start one right away, and Watch the audit to follow it
while it runs. Cloud checks can use workspace credits. Even in **Full access**,
deleting AmICited data requires confirmation and platform connection changes
ask by default. If a request needs approval, open the audit chat and
review the action above the message box. Choose **Allow** or **Don’t allow**.
Unanswered requests expire after ten minutes. Turn off the daily audit
or change its time in the audit's Settings.

Select an issue title to review the finding in the right drawer. In list view,
use the arrows to move between issues. Press Escape to return to the list.
The drawer’s **Issue actions** menu includes **Mark as done** and **Dismiss**.

**Fix it** starts a new chat for the issue’s website and sends the finding to
your assistant. If no assistant is ready, choose one and send the draft.
Open an issue and choose **Fix with instructions** to review the request and
add your own directions before sending. Once the assistant has replied, **Open
chat** takes you to its answer. For a disconnected report, choose
**Domain settings** to connect it in your browser. Review changes shows what
visitors would see, along with available preview and file changes. Marking an
issue done or settling its chat records the decision. Use Dismiss to hide a
finding and Restore to bring it back.

**Fix all** starts one chat that fixes every open issue of a website. The
assistant groups similar issues, starts a chat for each group with at most
three running at once, and follows them until they finish. With site files
connected, each group is fixed in its own worktree and opens a pull request;
otherwise you get copy and CMS steps. It ends with a page that lists the
changes in the order to merge or apply them. Nothing is merged for you, and
connections stay for you to set up.

Issues and AI Visibility share the website you pick and remember it.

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

Choose **AI Visibility** in the sidebar or **Open AI visibility** in the
command palette. Free monitoring runs on this computer. Keep AmICited Desktop
running and the computer awake at the daily check time. If you miss a check,
the app catches up on the most recent one when you return. You can leave
**Background workers** off.

Choose the website and local check time under the title. Each enabled prompt
runs in the available AI apps from this computer's country.

During free monitoring setup, select the AI apps you want to use, choose your prompts and
select **Run first check**. Follow progress in the first-check chat. If you
skipped setup, open **AI Visibility → Local prompts** and select **Add prompts**, then
**Add and run now**. You can also wait for the scheduled check.

The one-time cloud check during setup doesn't add prompts to your computer.
Choose **Add a prompt** to write a question or **Suggest new prompts** to get
ideas. Generating suggestions can use workspace credits. Only the prompts
you select are added to daily monitoring. Adding Desktop prompts leaves
your cloud schedule unchanged.

For a website already in your workspace, choose **View in AmICited dashboard**
to open its results in your browser. The report can take a few minutes to
update after upload. When AmICited confirms an answer is available, Desktop
can notify you.

An empty Free workspace can start checks before it has a cloud website.
Review mentions in Desktop. To sync results, add the same hostname in that
workspace when your plan allows it. Desktop can then link the matching site
and upload recent eligible results. Older checks can expire before linking.

- **Local prompts** lists only the prompts saved on this computer. Choose Add prompts to paste them,
  upload a CSV, or generate them from a web page. This computer checks up to 20
  prompts a day across all workspaces.
- **Dashboard** shows which apps need attention and the checks this computer
  ran. Select **Manage AI apps** to test a connection. Open the AmICited
  dashboard to see uploaded and cloud results together, including share of
  voice over time, competitors and cited domains. Once there are answers, Analyze with agent opens a
  chat where the agent reads them and files Issues for what to change on the
  website.

For linked sites, Desktop uploads the prompt, check status, answer and
sources to the website's AmICited workspace as each check finishes. Claude
results are excluded.
Your AI sign-ins stay on this computer. A blocked check can upload its status
without an answer. Compare the answer count with the last successful upload
to see what happened. If you're offline, reopen the app as soon as you're
back online. Free uploads cover today and yesterday in UTC.

Choose a prompt to see each app's latest result, edit or delete the prompt,
or open its history in AmICited to read uploaded answers and sources.

**Run and watch** shows today's check as it runs. You can hide the window
and keep working. If you retry the same check, Desktop keeps successful
answers and retries missing ones. If an app asks you to sign in, follow the
link to **Dashboard** and choose **Sign in** for that app. For technical failures,
**Report on GitHub** opens a draft with the apps and errors for you to review.
Your website and prompts are excluded.

### Connect the AI apps

Choose **Verify** to try a test question without using your daily prompt
allowance. **Check passed** means the test worked. Gemini and Google AI
Overviews are checked separately but share one Google sign-in. Google AI
Overviews passes even when Google shows no overview for the question.
Choose **Skip** to skip an app's test or **Finish** to skip the remaining
tests. You can verify a skipped app later.

Google AI Mode runs only in the AmICited cloud. Use the AmICited dashboard
to manage cloud prompts or check another country.
Your local Google sign-in covers Gemini and Google AI Overviews.

Open **How it works → Manage sign-in alerts** to set up notifications on
this computer. When a check needs a sign-in or a browser challenge, open
the alert and sign in or choose **Verify**. After you finish, Desktop retries
the missing checks for that app. Other apps can keep running. If alerts are
off, open **AI Visibility → Dashboard** to see which checks need help.

If the app asks you to sign in or solve a CAPTCHA, do it in the browser that
opens below. The check continues by itself once you are through; Continue
retries it at any time. A failed check files an issue; choose Retry to check
again.
