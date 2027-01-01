# FPL Signals: its own checks

His words, 1 Jan 2027: "start doing this" (the five-item checks list from the Jeevs Security & Checks session, 29 Dec 2026). To this card: "Yes, all five"; alerts: "Jeevs 09:00 (Recommended)".

Found first: neither GitHub workflow covers any of the five. `test.yml` runs the syntax check and the server gate on each push; `actuals.yml` rebuilds the actuals feed every six hours. The app already records how fresh every feed is in `/api/status`; nothing reads it except the Status page.

## Changes

1. **Health check.** A new `/api/health` answers 200 when the server answers and its own refresh loop has run in the last 90 minutes, else 503. The compose file checks it every minute with node (the slim image has no curl). A server script in this repository, run from cron every five minutes, restarts the app after two unhealthy checks in a row, never during a release (`~/fpl-deploy.lock`) and at most once in six hours. This copies the Jeevs watchdog.
   - Reuses: `/api/status` fields; the Jeevs watchdog's rules.
   - New: the endpoint, the healthcheck, `tools/server/checks.sh`, one crontab line.
2. **Container limits.** A memory cap (1.5 GB, see below), at most 256 processes, and a read-only file system with a small `/tmp` in memory, as Fintel has. Today it uses 406 MB and writes nothing outside `/state`. Measured before the cap went on: a deadline snapshot peaked at 774 MB, so the cap is 1.5 GB (as Jeevs has), not 1 GB, to leave room for a feed build at the same time.
   - Reuses: Fintel's compose settings.
   - New: nothing visible.
3. **Weekly security scan.** A GitHub workflow every Sunday builds the image and scans it for known security flaws (the app has no npm packages, so the base image and Node are what count). Dependabot also proposes base-image and workflow updates as pull requests for you to merge. If anything serious is found, the run fails.
   - Reuses: the pinned-action style of `test.yml`.
   - New: `.github/workflows/scan.yml`, `.github/dependabot.yml`. The base image is pinned by digest, so live runs exactly what was scanned (a deploy used the cached `node:24-slim`, however old).
4. **Periodic audit.** A checklist, `docs/audit.md`, covering speed (the page timings rig), security (headers, the content policy, secrets, anything private in this public repository), tidy-up (unused code, stale worktrees and branches), The Scout's cost, and open pull requests. It runs monthly beside the Jeevs monthly audit. The first run is now, as part of this change.
   - New: the checklist.
5. **Feed checks with a repeating alert.** `/api/health` also lists each feed that is late, by rules:
   - FPL data over 3 hours old;
   - odds over 6 hours old while a match is within 7 days;
   - any news source failing for over 24 hours, or all news over 3 hours old;
   - TV listings over 9 days old (they are pushed weekly from your PC);
   - the actuals feed over 12 hours old;
   - a deadline snapshot missed;
   - the field sample not built 12 hours after a deadline, or failing for 2 days;
   - the stats dataset (FPL Core Insights) marked stale.

   The Status page shows the same list. Once an hour the server script hands the list to Jeevs. Jeevs' 09:00 alert says each item the first morning and again each week it lasts (its own retell rule). That side is a small Jeevs change, passed to the Jeevs Redesign chat, and until it is live the reports are ignored.
   - Reuses: the Status page's rows and chips.
   - New: the rules and the alert.

Maths: none. No projection, rating or signal moves.

Checks: new gate checks for `/api/health`:
- fresh state gives 200 and no late feeds;
- each rule's stale case is named;
- a stopped refresh loop gives 503.

One existing check changed, with his yes (1 Jan 2027, "Yes, add it"): the pages suite's invented "everything fresh" status now says no late feeds, because it copied the frozen test state's weeks-old list. The release script's address check now reads added lines only, with his yes (1 Jan 2027, "Yes, added lines only"), so removing the address passes. Two new pages checks: a late feed turns its Status row red, and its hover says why.

Opportunities and gaps:
- The server's ssh address is written in `scripts/fetch-tv.mjs`, in this public repository. Remove it and read it from the environment (small; the address is already public in history).
- The server has no `~/fpl-live-commit`, so the release script falls back to main. Record it at this release (tiny).
- Premier Injuries and Ben Crellin are failing today; the new feed check will name them. Fixing them is separate.
- 80 remote branches were already merged into main. Deleted at his word, 1 Jan 2027: "delete the merged branches too". 16 worktrees remain beside the checkout.
- `tnFeed` and `tnStories` have been unused since Team News Latest; this change removes them.
- The Status page's Field sample row never showed a time (it read the wrong field); now it does.
- The content policy still allows inline scripts, because the pages use inline `onclick`; Jeevs removed its own in #525. Offered, larger.

Declined ideas go to the backlog.

Reuses: /api/status, the Jeevs watchdog rules, Fintel's compose limits, test.yml's pinned actions, the Status page rows.
New: /api/health, a compose healthcheck, tools/server/checks.sh, scan.yml, dependabot.yml, docs/audit.md, the feed rules and the morning alert.
