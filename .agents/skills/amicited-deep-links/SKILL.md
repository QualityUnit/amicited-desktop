---
name: amicited-deep-links
description: Show AmICited cloud data in the desktop app by deep linking to the cloud dashboard instead of building charts or tables. Use when a desktop view needs to show visibility, prompt, citation, competitor, traffic or any other data the AmICited cloud already shows.
---

# AmICited deep links

The AmICited cloud (`https://app.flowhunt.io/amicited/...`) already draws every
chart and table for a workspace's websites. The desktop app does not redraw
them. When a view needs to show that data, link to the cloud page for the same
workspace and website. The AI Visibility page is the first example.

## Rules

- Do not add local charts, trend lines, KPI tiles, top-N lists or history tables
  for data the cloud has. AmICited computes them once; a second copy in the
  desktop drifts and shows different numbers. Link to the cloud page instead.
- Only what this computer did stays local: the prompts and their settings,
  which checks ran, and how each ask ended (named, position, failure reason).
  Answer text, sources, brands and fan-out are uploaded and read in the cloud.
- Build every URL with `cloudPageUrl(page, { workspaceId, domainId, promptId })`
  from `@amicited/cloud-client/model`. It sets the cloud's own query params, `ws`,
  `domainId` and, on the Prompts page, `prompt`. Add a page to its `CloudPage`
  union when you link a new one.
- Render the link with `CloudDashboard` (`apps/web/src/amicited/CloudDashboard.tsx`):
  a card with a title naming what the user gets, one line of description, an
  action button, and a drawn chart preview (use `compact` inside dense pages).
  Put it where the user looks for the data, first in the view, not as a footer
  link.
- The link opens in the user's own browser, where they are already signed in to
  AmICited. Do not embed the cloud page: it refuses iframes, and an embedded
  browser would need a second sign-in.
- Only link when the website is in a workspace (`domain.domainId` is set).
  Without it the cloud has nothing to show.

## Finding the right cloud page

The cloud frontend lives in the FlowHunt repo (`QualityUnit/urlslab-app`). In a
local clone, read `origin/main`, not the working tree:

- Routes: `git -C <repo> ls-tree -r --name-only origin/main 'frontend/src/app/amicited/(gated)'`.
  A `page.tsx` at `(gated)/<path>/` is served at `/amicited/<path>`.
- Path constants: `frontend/src/lib/urlslab/paths.ts` (`AMICITED_DASHBOARD`,
  `AMICITED_PROMPTS`, ...).
- Query params: `frontend/src/lib/urlslab/constants.ts` (`WS_PARAM = "ws"`,
  `DOMAIN_PARAM = "domainId"`). Page-specific params, such as `?prompt=<cloud
  prompt id>` on `/amicited/prompts`, are read in that page's component.

## Example: AI Visibility

- Dashboard tab: `CloudDashboard` with `cloudPageUrl("dashboard", domain)`,
  then how this computer's latest check went.
- Prompts tab: each prompt's latest check, and a link to its answers with
  `cloudPageUrl("prompts", { ...domain, promptId: prompt.cloudId })`. The cloud
  id is learned from uploads, so a prompt not yet uploaded has no link.
- Sync line: "Synced to AmICited · 5m ago · View in AmICited" switches to the
  Dashboard tab.
