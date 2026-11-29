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
from a paid tool leaves local and free tools available.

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

After setup, a short tour shows Issues, AI Visibility and your chats. The
compass button at the bottom of the sidebar replays it.

Every website in your AmICited workspace gets a daily audit: every day at 06:00
an agent reads all of that domain's AmICited reports and adds an issue for each
problem it finds. A report you have not connected yet becomes a Connect issue
at the top of the list. The first audit starts as soon as the website is added
and sets up your account first: it runs a site audit and the free AmICited
checks, and starts AI visibility tracking with five prompts (on a free plan, the
prompts you chose run on this computer). It waits for those results and turns
what they find into issues. Audits run AmICited tools without asking. Turning the audit off in its Settings keeps it off. If the
computer was off or asleep at the audit time, it runs once when the app is open
again; on the desktop app, Settings in the audit line can open AmICited when the
computer starts. Change the time or add instructions there too.

Start opens a thread on the issue's domain where an agent does the fix. The
issue shows In progress while the agent works and Ready for review when it is
done. Mark it as done, or let the next audit confirm the fix. Dismiss hides an
issue the audit should not raise again; Restore brings it back. A new chat shows
the next issue to fix under the message box.
