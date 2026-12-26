# FPL Signals: what differs from Jeevs in each step

FPL Signals is its own repository, aykayai/fpl-edge. It is checked out at `Desktop/aykay AI/fpl-signals`, with one worktree per change beside it (`fpl-signals-<piece>`).
- **`main`** is the source of truth. Andy merges each pull request into it, and GitHub Pages serves it as the backup copy.
- **Live** runs from `~/fpl-signals` on the same server, port 8090, compose project `signals`. A release goes live before Andy merges it, so live can be ahead of `main` for a while. The commit that is live is recorded on the server in `~/fpl-live-commit`.
- The old live branch, `claude/fpl-signals-server`, stopped at v14.9.0 in November 2026: do not build on it or push to it.

The nine steps are the same; these are the places where FPL Signals does things its own way. Its repository carries a copy of this skill and its own CLAUDE.md.

aykayai/fpl-edge is public, so nothing private goes in it. Its copy of this skill leaves out `apps/fintel.md`. `$SERVER` stands for the server's ssh address, which is in the private aykayai/jeevs CLAUDE.md and in your memory, never in that repository.

## 1. Claim

`tools/claim.sh` lives in the Jeevs repository, but the claims sit on the server, so claim by hand:

```bash
ssh $SERVER 'mkdir -p ~/jeevs-claims && mkdir ~/jeevs-claims/fpl-PAGE && echo "SESSION BRANCH $(date -u +%F\ %H:%M) what" > ~/jeevs-claims/fpl-PAGE/who'
```

If `mkdir` fails, read `who`: another session is on it, so stop. When you are done: `rm -rf ~/jeevs-claims/fpl-PAGE`.

## 2. Rules

- That repository's CLAUDE.md and `docs/ui-notes.md`.
- The house style, Look A (his picks, 13 Oct 2026):
  - Geist, neutral greys (#0A0A0A, #171717), a 5% ring, radii 6, 8 and 12;
  - white primary buttons, Title Case, no letter-spaced capitals;
  - green figures and an orange gameweek;
  - header figures as cards with no sparklines (title and (i), figure, change line).
- The FPL memories (MEMORY.md lists them): fixture chips (one fxChip, the FDR5 scale everywhere), club crest not kit, tooltips short, optimal space (My Season is the standard), the player card, the phone pass (all phone rules under `@media(max-width:620px)`), brand Convergence.
- A change to a projection, a rating or a rule is a maths change: say so on the card. The regression suite fails by design when a figure moves, so prove the change another way (a backtest, worked numbers).

## 3. The card

- **Reuses:** the nearest panel with the same piece in `app-render.js`, `app-core.js`, `app-squad.js` or `index.html`; take its markup and classes.
- **New:** anything the app lacks.
- There is no register check for FPL Signals: the New line and his yes are the only guard.

## 4. Mock

Use a rig that renders the real app with invented state for anything of his (his squad, his leagues). The FPL Player Data and roadmap memories describe the rigs (headless Chrome over DevTools, or the app in jsdom against a local server). Picture it at 1536x864 and 412x860, before and after or option A and B.

## 6. Checks first

- New checks go in the matching `server/test_*.mjs` (the gate, rules, pages, extra).
- Run `node server/test_gate.mjs` while building. The release script runs the whole set; to run it yourself: `STATE_DIR="$(git config fpl.rig)/state" JSDOM_DIR="$(git config fpl.rig)" EXTRA=test_rules.mjs node server/run_tests.mjs`.
- Suite floors live in `run_tests.mjs`: a fall is a signal, not a fix.

## 7. Release

```bash
tools/ship.sh SESSION X.Y.Z "PR title" CARD.md
tools/ship.sh --check SESSION X.Y.Z "PR title" CARD.md   # everything up to the deploy, changing nothing live
```

Run it from that repository (his words, 26 Dec 2026: "do the fpl signals release script too"). It stops at the first fault:
- **0. Conformance:** the card's lines, a clean branch, the test rig, and no server address in the change or the card.
- **1. Main and live:** it merges `main`. It refuses a branch that lacks the live commit, because deploying it would undo another session's release. Merge the commit it names, then rerun.
- **2. Version:** it must be above the live one; the script sets it in all three files and commits it.
- **3.** It pushes and opens the pull request to `main`, with the card as its body.
- **4. Tests:** every suite, with the regression suite compared against the live commit. When projections move on purpose, the card needs a line starting "Figures move:" with what Andy agreed; without it, a failed regression suite stops the release.
- **5-6. Lock:** it takes FPL Signals' own lock, `~/fpl-deploy.lock` (his words, 26 Dec 2026: "fintel, jeevs and fpl signals should have their own deploy locks"), then checks main and live again under it.
- **7-8. Deploy:** from git. Then live must serve the new version, answer on the page, every script and `/api/status`, equal the commit exactly, and log no errors.
- **9.** It releases the lock and your claim. Andy merges the pull request.

Two git settings on this machine hold what a public repository must not: `git config fpl.server` (the address) and `git config fpl.rig` (the test rig: `Desktop/aykay AI/fpl-signals-rig`, a frozen state and jsdom). After Andy merges, check `git diff HEAD origin/main`: commits pushed after his merge miss main (29 Nov 2026).

Never settle a version conflict with `--ours` on a whole file: take theirs, then rerun.

## 8. Pictures

Open the live app in the in-app pane, reload (hash navigation keeps old code), and picture it at 1536 and 412 beside the approved mock.
