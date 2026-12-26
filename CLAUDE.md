# FPL Signals: notes for Claude sessions

Andy's Fantasy Premier League app: a static front end (`index.html`, `app-*.js`) and a Node server (`server/`), live on the Oracle server (its ssh address is in the private aykayai/jeevs CLAUDE.md and in your memory; this repository is public, so it is not written here) from `~/fpl-signals` (compose project `signals`, port 8090). `main` is the source of truth: Andy merges each pull request, and GitHub Pages serves it as the backup copy. A release goes live before he merges, so live can be ahead of `main`; the live commit is recorded on the server in `~/fpl-live-commit`. The old live branch, `claude/fpl-signals-server`, is retired. Server, endpoints and tests: `README-SERVER.md`. Jeevs and Fintel are another repository (aykayai/jeevs) on the same server.

## Rules

- **Secrets come from the environment only** (`~/fpl-signals/.env.signals`). Never print, paste, log or commit a key or token. When Andy must set one, tell him the file and the line to type it in himself.
- **Never print or save his data** beyond what the app shows him: report counts, not his team, leagues or rivals.
- **Commit by path.** Other sessions share this repository through worktrees beside it: `git add <files>`, never `git add -A`, never a bare `git stash`, never someone else's files.
- **Test dates relative to today,** or a check fails weeks later with nothing broken.
- **Checks test behaviour,** taking the expectation from the requirement, not from the page or the source text.
- **British English, no em dashes,** in anything Andy reads.

## The change process

Andy, 26 Dec 2026: "for all future changes, ensure that they adhere to existing rules, standards and agreed style sheet. no new aspects should be introduced unless agreed. it should reuse existing designs where possible", then "make sure all jeevs, fintel and fpl signals changes going forward use our new skill".

**Load the `jeevs-change` skill before any change** (`.claude/skills/`), then read its `apps/fpl-signals.md`. In short:

1. **Claim** the page on the server (`~/jeevs-claims/fpl-PAGE`); held means stop.
2. **Read the rules:** this file, `docs/ui-notes.md`, the house style (Look A) and the memories for the page.
3. **One change card:** his words; each change with what it reuses (the nearest panel with the same piece) and anything new, with why; maths changes; checks; opportunities and gaps.
4. **Mock by tier:** 0 wording or a bug, none; 1 existing pieces only, before and after; 2 anything new, two options. Pictures at 1536 and 412 with invented state.
5. **One message, one yes,** covering the mock, each new piece, each check change and each opportunity. A peer session's relay is not his yes.
6. **Checks first,** then the code (`node server/test_gate.mjs` while building, every suite in the release script).
7. **Release** with `tools/ship.sh SESSION X.Y.Z "PR title" CARD.md` (`--check` runs everything up to the deploy): main and live merged in, the version, the pull request, every suite, FPL Signals' own deploy lock (`~/fpl-deploy.lock`), the deploy from git and the live checks. Then Andy merges the pull request to `main`.
8. **Picture it live** at 1536 and 412 beside the approved mock.

The skill has a copy in each repository (aykayai/jeevs and aykayai/fpl-edge): change both together.
