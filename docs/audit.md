# FPL Signals: the monthly audit

Andy, 1 Jan 2027: "start doing this", for the checks list from the Jeevs Security & Checks session. This runs once a month, beside the Jeevs monthly audit. It checks what the automatic checks do not. Each run adds a dated section at the bottom: figures and counts only, never his team, leagues or rivals. Anything found goes to him as an offer with its size. Nothing is fixed quietly.

This repository is public. Write `$SERVER` for the server, never its address or the live site's name.

## The checklist

1. **Health.**
   - `/api/health` on the server says `ok` and lists no late feeds, or the late ones are known.
   - `docker inspect fpl-signals` shows `healthy`.
   - `~/fpl-checks.log` shows no restarts since the last run.
2. **Speed.** Open the live app at 1536x864 in headless Chrome and time every page, pop-up and the player card. Each redraw should stay under 100 ms and the page should be ready in under 1 s. Also read the container's peak memory (`/sys/fs/cgroup/memory.peak`) against its 1 GB cap.
3. **Security.**
   - The weekly scan passed, or its findings are handled.
   - Dependabot's pull requests are merged or answered.
   - The response headers and content policy are unchanged or tighter.
   - Search the repository for keys, tokens and anything private: the server's address, the live site's name, his team and league numbers outside the two known workflow lines.
   - The port listens on 127.0.0.1 only.
4. **Tidy-up.**
   - Functions nothing calls.
   - Remote branches already merged into main.
   - Worktrees beside the checkout that are finished.
   - Files on the server left over from dropped files.
5. **The Scout's cost.** The month's spend under `fpl:` in Jeevs' usage log (a read-only cipher read), against its $10 cap.
6. **Open work.** Open pull requests, branches not merged, and claims on the server (`~/jeevs-claims/fpl-*`) older than a day.

## 1 January 2027 (first run, v14.23.0)

- **Health:** `/api/health` is new in this release. Two news sources were failing on the day (Premier Injuries, Ben Crellin); the feed check names each once it has failed for a day.
- **Speed:**
  - The page was ready in 0.41 s.
  - Page redraws took 5 to 22 ms, pop-ups 31 to 53 ms, the player card 35 ms and Compare 49 ms.
  - Memory was 656 MB at its peak from 30 Dec to 1 Jan. It was measured again at the deadline snapshot before the 1 GB cap went on.
- **Security:**
  - No keys or tokens are in the repository.
  - The server's ssh address was written in `scripts/fetch-tv.mjs`, and this release removes it. It stays in the history; the server accepts only key sign-in.
  - The port listens on 127.0.0.1 only.
  - The headers are in place: nosniff, no-referrer, frame DENY, permissions, and a content policy. That policy still allows inline scripts (`'unsafe-inline'`) because the pages use inline `onclick` handlers. Jeevs removed its own in #525. Doing the same here is a larger job, offered to Andy.
- **Tidy-up:**
  - `tnFeed` and `tnStories` were unused since Team News Latest; both were removed.
  - 80 remote branches were merged into main. All 80 were deleted at Andy's word ("delete the merged branches too"), and their last commits were kept on the laptop so any of them can be put back. 2 unmerged branches are left.
  - 16 worktrees sit beside the checkout.
  - The server had no `~/fpl-live-commit` until this release.
- **The Scout:** $0.65 in November (48 questions), $0.42 in December (32), against a $10 cap.
- **Open work:**
  - No open pull requests.
  - The model check-up (returning players) is on its own branch and live as v14.23.0, with its pull request still to come.
