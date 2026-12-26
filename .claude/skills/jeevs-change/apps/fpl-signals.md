# FPL Signals: what differs from Jeevs in each step

FPL Signals is its own repository, aykayai/fpl-edge. It is checked out at `Desktop/aykay AI/fpl-signals`, with one worktree per change beside it (`fpl-signals-<piece>`).
- **Live branch:** `claude/fpl-signals-server`, served from `~/fpl-signals` on the same server, port 8090, compose project `signals`.
- **`main`:** what Andy merges. GitHub Pages serves it as the backup copy.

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
- Run `node server/test_gate.mjs` while building. Before release, run the whole set: `node server/run_tests.mjs` with STATE_DIR (a frozen state, holding `.frozen`), JSDOM_DIR and OLD_REF (the live commit), as in README-SERVER.md.
- Suite floors live in `run_tests.mjs`: a fall is a signal, not a fix.

## 7. Release (by hand, one step per command)

1. Check the live version (`curl -s http://127.0.0.1:8090/api/status` on the server). Then merge `origin/claude/fpl-signals-server` and `origin/main` into your branch. Never settle a version conflict with `--ours` on a whole file: take theirs, then bump again.
2. Bump the version (`node scripts/bump-version.mjs`) and commit by path.
3. Run the whole test set (step 6).
4. Take FPL Signals' own deploy lock (his words, 26 Dec 2026: "fintel, jeevs and fpl signals should have their own deploy locks"): `ssh $SERVER 'mkdir ~/fpl-deploy.lock && echo "SESSION BRANCH $(date -u +%H:%M)" > ~/fpl-deploy.lock/who'`. If mkdir fails, another session is deploying FPL Signals: read `who` and wait. Jeevs and Fintel deploys do not block it. Holding it, fetch again. If the live branch moved past yours, release the lock, merge and test again.
5. Deploy from git: `git push -q origin HEAD:claude/fpl-signals-server && git -c core.autocrlf=false archive --format=tar.gz HEAD | ssh $SERVER 'cd ~/fpl-signals && tar xzf - && docker compose -f docker-compose.signals.yml -p signals up -d --build'`.
6. Health: `/api/status` reports the new version, and the container log has no errors since the deploy.
7. Release the lock (`ssh $SERVER 'rm -rf ~/fpl-deploy.lock'`) and the claim.
8. Open the pull request to `main` with the card as its body; Andy merges it. After he merges, check `git diff HEAD origin/main` against the live version (29 Nov 2026: commits pushed after his merge missed main).

## 8. Pictures

Open the live app in the in-app pane, reload (hash navigation keeps old code), and picture it at 1536 and 412 beside the approved mock.
