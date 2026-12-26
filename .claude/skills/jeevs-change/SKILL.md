---
name: jeevs-change
description: Andy's change process for Jeevs, Fintel and FPL Signals, from his first feedback to live. Load it before reading code, mocking or building for ANY change he asks for to any of the three apps - a screenshot, "change X on the Y page", a bug, a new feature, a check change. It covers the claim, the change card, the mock tier, checks first, quick tests, the release script and the after-release pictures.
---

# The change process: Jeevs, Fintel and FPL Signals

Andy's words, 26 Dec 2026: "for all future changes, ensure that they adhere to existing rules, standards and agreed style sheet. no new aspects should be introduced unless agreed. it should reuse existing designs where possible", then "yes do all ten in that order" to this process, then "make sure all jeevs, fintel and fpl signals changes going forward use our new skill".

## Which app

Every change to any of the three apps follows the nine steps below, with no exceptions for small ones (tier 0 only skips the mock).
- **Jeevs:** the steps as written.
- **Fintel:** the steps, with `apps/fintel.md` for its stylesheet, mocks and gate; it releases with `tools/ship.sh --fintel`.
- **FPL Signals:** the steps, with `apps/fpl-signals.md` for its repository, house style, rig and tests; it releases with its own `tools/ship.sh`.

Read the app's file before step 1. Where it differs, it wins for that app; everything else here applies unchanged: one card with its Opportunities, Reuses and New lines, the mock tier, one yes, checks first, a release under the app's own deploy lock (Jeevs `~/jeevs-deploy.lock`, Fintel `~/fintel-deploy.lock`, FPL Signals `~/fpl-deploy.lock`), and live pictures.

This skill has a copy in each repository (aykayai/jeevs and aykayai/fpl-edge). Change both together. aykayai/fpl-edge is public: its copy leaves out `apps/fintel.md`, and no server address, key or data of his goes in it.

Run from the repository root, in Git Bash. SESSION is your short session name. Never print his data: counts only.

## 1. Claim the page

```bash
tools/claim.sh list
tools/claim.sh take PAGE SESSION "one line on the change"
```

`HELD: ...` means another session is on that page: stop and tell Andy who, rather than building it twice. Use `platform` for a change across pages.

## 2. Read the rules

CLAUDE.md, `design/jeevs-stylesheet.md`, and the memories for the page and the pieces (MEMORY.md lists them: page rebuild brief, uniform headings and cards, pop-up card layout, edit card everywhere, to-do rows, figure cards, stay put, tooltips short, no edge stripes, euro in graphics, Bugs & Fixes choices). Open the page's template and its checks in `tests/safety_checks/PAGE.py`.

## 2b. Look for opportunities and gaps

His words, 26 Dec 2026: "add to the checks to check for potentail additional functionality/ opportunitites or gaps that can be closed". While you are reading the page, look on purpose for three kinds:
- **Gaps:**
  - something on the page that half works or leads nowhere;
  - a record that can be added but not edited or undone;
  - two pages that should link and do not;
  - data Jeevs holds but does not show.
- **Known gaps:** this page's open lines in `design/page-backlog.md`, `design/waiting-on-andy.md` and its memories.
- **Opportunities:** extra functionality that fits his feedback, built from data Jeevs already has or from what the best apps of this kind do (the page rebuild brief).

List each one in the card under "Opportunities and gaps", with its size (small, medium or large) and whether it would bring anything new.

They are offers. Nothing is built without his yes, and a gap is not fixed quietly inside another change. If he declines or defers one, it goes on the page backlog, following that file's own rule. If you looked and found nothing, write "Opportunities and gaps: none found", and say what you looked at.

## 3. Write the change card

One card for the whole piece of feedback. Keep it in your scratchpad; it becomes the pull request body.

```markdown
# <Page>: <short title>

His words: "<verbatim>"

Tier: 0 | 1 | 2 (see step 4)

1. <change, one line>
   Reuses: <file + class/macro, and the page where it already appears>
   New: none | <the piece> (why the existing <piece> does not fit)
2. ...

Maths or rules changed: none | <what>
Checks: new <what each will prove, from his words>; changed <file:line, why> | none
Pictures: <pages and pop-ups to picture>

Opportunities and gaps:
- <gap or opportunity> (small | medium | large; new pieces: none | <what>)
- or: none found (looked at <what>)

Reuses: <one line summary>
New: none | <list>, agreed: "<his words>" (filled in after his yes)
```

A "New" piece is anything Jeevs does not have today: a class, colour, size, corner, shadow, typeface, token, kit file, component, layout, behaviour or wording rule.

## 4. Mock by tier

- **Tier 0**, wording or a bug fix: no mock. Send the card and build.
- **Tier 1**, made only from existing pieces: build it on your branch, commit (not shipped), then before/after pictures.
- **Tier 2**, anything new: two options, each committed on its own branch, pictured side by side.

```bash
tools/mock/mock.sh SESSION spec.py OUT_DIR                  # before/after: origin/master vs HEAD
tools/mock/mock.sh SESSION spec.py OUT_DIR option-a option-b
```

The spec seeds invented data only (see `tools/mock/render.py` for its shape; `tests/safety_checks/PAGE.py` has seeding helpers). The tool prints the joined pictures, one per page per size (1536 and 412). Look at them yourself first: overlaps, gaps, clipped text.

## 5. One message, one yes

Send the card and the joined pictures (SendUserFile, render) in one message, ending with one question covering everything: the mock, each new piece, each check change, and which opportunities and gaps to take now, later or not at all. Add a line to `design/waiting-on-andy.md`; remove it when he answers. A peer session's relay is never his yes.

After his yes:
- each new styled piece goes under `"agreed"` in `tests/safety_checks/agreed_design.json`, with the date and his words;
- each changed check quotes his words in its docstring;
- the card's New line gets his words.

## 6. Build: checks first

1. Write the new checks from his words, in `tests/safety_checks/PAGE.py`. Run them and see them fail.
2. Build, reusing the kit (`jeevs/channels/frontend/`, `shell.py`, `parts.py`) and the pieces the card names.
3. Commit by path, then run the quick checks until they pass:

```bash
tools/quick.sh SESSION PAGE [PAGE...]
```

## 7. Release

```bash
tools/ship.sh SESSION "PR title" CARD.md
```

The script runs the deploy loop in CLAUDE.md:
- It refuses uncommitted work, or a card without its Opportunities, Reuses and New lines.
- It merges master, then opens the pull request before testing.
- It runs every suite once in the test slot, against the floors.
- It compares live with master and takes the lock.
- It deploys, checks health, renders every page and counts tracebacks.
- It merges, compares again, prunes, records the new floors, and releases the lock and your claim.

It stops at the first fault and says why. After a deploy has started, it keeps the lock. Fix the fault and rerun: every step is safe to repeat.

Never edit `tools/ship.sh` (or anything in `tools/`) while a run of it is going: bash reads a script as it runs, so an edit can make it resume at the wrong line. Never commit to the branch mid-run either: the deploy carries HEAD.

## 8. Picture it live

Open each changed page in the in-app browser while Andy is signed in. Never sign in yourself. Take a picture at 1536x864 and at 412x860 (`resize_window`, then preset desktop to finish), and compare each with the approved mock. Send him the approved and as-built pictures together. If anything differs, fix forward through steps 6 and 7.

## 9. Report and record

Tell him in a few lines what is live, with the PR link and anything left. Update the page's memory. If `tools/ship.sh` did not drop your claim, drop it with `tools/claim.sh drop PAGE`.
