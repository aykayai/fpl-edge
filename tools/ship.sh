#!/usr/bin/env bash
# The FPL Signals release script (Andy, 26 Dec 2026: "do the fpl signals
# release script too"). One command from a tested branch to live. It prints
# what each step found and stops at the first fault. Rerun it after a fix:
# every step is safe to repeat.
#
#   tools/ship.sh SESSION X.Y.Z "PR title" CARD.md
#   tools/ship.sh --check SESSION X.Y.Z "PR title" CARD.md
#
# --check runs the tests and every check under the lock, then stops before
# the deploy: nothing is pushed, no version is set and live is untouched.
#
# CARD.md is the change card and the pull request body, with lines starting
# "Opportunities", "Reuses" and "New". When the change moves projections on
# purpose the regression suite fails by design: the card then needs a line
# starting "Figures move:" saying what Andy agreed, or the script stops.
#
# What is live is a commit, recorded on the server in ~/fpl-live-commit.
# Andy merges the pull request afterwards, so live can be ahead of main for
# a while; a branch that lacks the live commit is refused, or it would undo
# another session's release (24 Nov 2026).
#
# This repository is public. The server's address and the test rig's folder
# come from this machine's git settings, never from a file here:
#   git config fpl.server USER@HOST
#   git config fpl.rig FOLDER      (holds state/ with .frozen, node_modules/jsdom)
set -u
cd "$(git rev-parse --show-toplevel)" || exit 2

say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*"; exit 1; }
check=0
if [ "${1:-}" = "--check" ]; then check=1; shift; fi
who=${1:?session name}; version=${2:?version, X.Y.Z}; title=${3:?PR title}; card=${4:?change card file}
SERVER=$(git config fpl.server) || stop "no server address: git config fpl.server USER@HOST"
RIG=$(git config fpl.rig) || stop "no test rig: git config fpl.rig FOLDER"
LOCK=fpl-deploy.lock
FC="docker compose -f docker-compose.signals.yml -p signals"
branch=$(git rev-parse --abbrev-ref HEAD)
log="$(git rev-parse --absolute-git-dir)/ship-$who.log"
: > "$log"

take_lock() {   # waits up to 40 minutes for the holder
  local shown=""
  for _ in $(seq 1 40); do
    if ssh "$SERVER" "mkdir ~/$LOCK 2>/dev/null && echo '$who $branch $(date -u +%H:%M)' > ~/$LOCK/who"; then echo "took ~/$LOCK"; return 0; fi
    [ -n "$shown" ] || { shown=1; echo "~/$LOCK is held: $(ssh "$SERVER" "cat ~/$LOCK/who 2>/dev/null")"; echo "waiting..."; }
    sleep 60
  done
  return 1
}
drop_lock() { ssh "$SERVER" "rm -rf ~/$LOCK" && echo "released ~/$LOCK"; }
mine_locked() { ssh "$SERVER" "grep -q '^$who ' ~/$LOCK/who 2>/dev/null"; }
after_lock() { printf '\nSTOPPED after the deploy began: %s\nThe lock is kept (~/%s). Fix forward and rerun tools/ship.sh, or put the last live commit back, then release it.\n' "$*" "$LOCK"; exit 1; }

served_version() { ssh "$SERVER" 'curl -s http://127.0.0.1:8090/app-core.js' | grep -oE 'APP_VERSION="[0-9.]+"' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+'; }
branch_version() { grep -oE 'APP_VERSION="[0-9.]+"' app-core.js | grep -oE '[0-9]+\.[0-9]+\.[0-9]+'; }

# The commit that is live: the recorded one, or main before the first record.
live_commit() {
  local c; c=$(ssh "$SERVER" 'cat ~/fpl-live-commit 2>/dev/null')
  [ -n "$c" ] || { git rev-parse origin/main; return; }
  git cat-file -e "$c^{commit}" 2>/dev/null || { echo "missing"; return; }
  echo "$c"
}

live_vs() {   # live_vs REF before|after: what live holds that REF does not explain
  # before: a file matching an earlier version on main is only behind (the
  # feeds bot moves data/ on), so it passes. after: any difference counts.
  # A file main once had and dropped is left over (the copy never deletes):
  # it is named on stderr and does not stop a release.
  local ref=$1 mode=$2 t line f; t=$(mktemp -d)
  mkdir -p "$t/live" "$t/ref"
  ssh "$SERVER" 'docker exec fpl-signals tar czf - -C /app .' | tar xzf - -C "$t/live"
  [ -f "$t/live/app-core.js" ] || { echo "live code could not be read"; rm -rf "$t"; return; }
  git -c core.autocrlf=false archive "$ref" | tar xf - -C "$t/ref"
  while IFS= read -r line; do
    case "$line" in
      "Files $t/live/"*)
        f=${line#"Files $t/live/"}; f=${f%% and *}
        [ "$mode" = before ] && [ -n "$(git log origin/main -1 --format=%h --find-object="$(git hash-object --no-filters "$t/live/$f")" -- "$f")" ] && continue ;;
      "Only in $t/live"*)
        f=${line#"Only in $t/live"}; f="${f%%: *}/${line##*: }"; f=${f#/}
        [ -n "$(git log origin/main -1 --format=%h -- "$f")" ] && { echo "left over on the server, dropped from the repository: $f" >&2; continue; } ;;
    esac
    echo "${line//$t\//}"
  done < <(diff -rq --strip-trailing-cr "$t/live" "$t/ref" | grep -v "^Only in $t/ref")
  rm -rf "$t"
}

holds_live() {   # does this branch hold what is live? prints why not
  local c; c=$(live_commit)
  [ "$c" != missing ] || { echo "the live commit is not in this repository: git fetch --all, or find the session that released it"; return 1; }
  git merge-base --is-ancestor "$c" HEAD && return 0
  echo "live holds a release this branch lacks (its pull request may be waiting for Andy): git merge $(git rev-parse --short "$c"), then rerun"
  return 1
}

say "0. Conformance"
[ "$branch" != main ] || stop "ship from a branch, not main"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || stop "the version must be X.Y.Z"
git diff --quiet HEAD || stop "commit first: tracked files have changes"
[ -f "$card" ] || stop "no change card at $card"
grep -q "^Opportunities" "$card" || stop "the card needs its Opportunities and gaps line (or \"none found\", saying what was looked at)"
grep -q "^Reuses" "$card" && grep -q "^New" "$card" || stop "the card needs a Reuses line and a New line"
[ -f "$RIG/state/.frozen" ] || stop "the test rig has no frozen state at $RIG/state"
[ -d "$RIG/node_modules/jsdom" ] || stop "the test rig has no jsdom at $RIG/node_modules"
git fetch -q origin || stop "could not fetch"
host=${SERVER#*@}
# Added lines only (Andy, 1 Jan 2027: "Yes, added lines only"): a change that
# removes the address passes; one that adds it anywhere still stops.
if { git diff origin/main...HEAD | grep -E '^\+' | grep -vE '^\+\+\+ '; git log --format=%B origin/main..HEAD; cat "$card"; } | grep -qF "$host"; then
  stop "the server's address is in the change, a commit message or the card: this repository is public"
fi
git diff --stat origin/main...HEAD | tail -1

say "1. Merge main; hold what is live"
git merge --no-edit -q origin/main || stop "the merge has conflicts: resolve them, commit, rerun"
why=$(holds_live) || stop "$why"
git log --oneline -1

say "2. Version"
was=$(served_version); [ -n "$was" ] || stop "live did not answer with a version"
if [ "$was" = "$version" ]; then
  mine_locked || stop "$version is already live: choose a higher version"
  echo "live carries this session's own earlier try at $version"
else
  [ "$(printf '%s\n%s\n' "$was" "$version" | sort -V | tail -1)" = "$version" ] || stop "$version is not above the live $was"
fi
if [ "$check" = 1 ]; then
  echo "live is $was; $version would be set at release"
elif [ "$(branch_version)" != "$version" ]; then
  node scripts/bump-version.mjs "$version" || stop "the version could not be set"
  git add app-core.js sw.js index.html && git commit -q -m "Version $version" || stop "could not commit the version"
  echo "live is $was; this release is $version"
else
  echo "live is $was; the branch is already at $version"
fi

say "3. Push and open the pull request"
if [ "$check" = 1 ]; then echo "skipped (--check)"; pr="none (--check)"; else
  git push -q -u origin HEAD || stop "could not push"
  pr=$(gh pr view --json url,state -q 'select(.state=="OPEN").url' 2>/dev/null)
  [ -n "$pr" ] || pr=$(gh pr create --base main --title "$title" --body-file "$card") || stop "could not open the pull request"
  echo "$pr"
fi

say "4. Every suite"
for f in app-*.js server/*.mjs server/lib/*.mjs scripts/*.mjs; do node --check "$f" || stop "$f does not parse"; done
STATE_DIR="$RIG/state" JSDOM_DIR="$RIG" OLD_REF="$(live_commit)" EXTRA=test_rules.mjs node server/run_tests.mjs 2>&1 | tee "$log"
summary=$(grep -E "^[0-9]+ of [0-9]+ suites passed" "$log")
[ -n "$summary" ] || stop "the tests did not finish"
failed=$(grep -E "^FAIL  [a-z]" "$log" | sed -E 's/^FAIL  //; s/ {2,}.*//')
if [ "$failed" = regression ]; then
  grep -q "^Figures move:" "$card" || stop "the regression suite failed: a projection or a page's text moved. If Andy agreed that, say so on the card in a line starting \"Figures move:\""
  echo "regression differs, as the card says: $(grep "^Figures move:" "$card" | head -1)"
elif [ -n "$failed" ]; then
  stop "$summary; failed: $(echo "$failed" | paste -sd, -)"
fi

say "5. The FPL Signals deploy lock"
if mine_locked; then had_lock=1; echo "this session already holds the lock: live carries its own earlier try"
else had_lock=0; take_lock || stop "the lock stayed held for 40 minutes; message its holder"; fi
before_deploy() { if [ "$had_lock" = 0 ]; then drop_lock; stop "$*"; else after_lock "$*"; fi; }

say "6. Main and live, under the lock"
git fetch -q origin || before_deploy "could not fetch"
# The feeds bot commits to data/ every few hours; only other changes count.
moved=$(git log --oneline HEAD..origin/main -- . ':(exclude)data')
[ -z "$moved" ] || { echo "$moved" | head -10; before_deploy "main moved since this branch was tested (above). Rerun: it merges main and tests again"; }
echo "the branch holds all of main"
why=$(holds_live) || before_deploy "$why"
if [ "$had_lock" = 0 ]; then
  d=$(live_vs "$(live_commit)" before)
  [ -z "$d" ] || { echo "$d" | head -20; before_deploy "live differs from its recorded commit: another session's live work. Ask before going on."; }
  echo "live matches its commit, $(git rev-parse --short "$(live_commit)")"
fi
if [ "$check" = 1 ]; then
  [ "$had_lock" = 1 ] || drop_lock
  say "Checked: $summary. Ready to release; nothing was pushed or deployed."
  exit 0
fi

say "7. Deploy from git"
since=$(ssh "$SERVER" 'date -u +%Y-%m-%dT%H:%M:%SZ')
git -c core.autocrlf=false archive --format=tar.gz HEAD | ssh "$SERVER" 'cd ~/fpl-signals && tar xzf -' || after_lock "the files did not reach the server"
ssh "$SERVER" "set -o pipefail; cd ~/fpl-signals && $FC up -d --build 2>&1 | tail -2" || after_lock "the build failed"
ssh "$SERVER" "echo $(git rev-parse HEAD) > ~/fpl-live-commit" || after_lock "could not record the live commit"

say "8. Live"
ok=""
for i in $(seq 1 36); do
  [ "$(served_version)" = "$version" ] && { ok=1; echo "serving $version after $((i*5))s"; break; }
  sleep 5
done
[ -n "$ok" ] || after_lock "live does not serve $version after three minutes"
ssh "$SERVER" 'curl -s http://127.0.0.1:8090/api/status' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(!j.dataset||!j.fpl)process.exit(1)})' || after_lock "/api/status did not answer in full"
for p in / $(grep -oE 'src="\./app-[a-z]+\.js\?v=[0-9.]+"' index.html | sed -E 's/src="\.(.*)"/\1/'); do
  c=$(ssh "$SERVER" "curl -s -o /dev/null -w '%{http_code}' 'http://127.0.0.1:8090$p'")
  [ "$c" = 200 ] || after_lock "$p answered $c"
done
echo "the page, its scripts and /api/status answer"
d=$(live_vs HEAD after)
[ -z "$d" ] || { echo "$d" | head -20; after_lock "live differs from the commit just deployed"; }
echo "live equals the commit deployed"
errs=$(ssh "$SERVER" "docker logs --since $since fpl-signals 2>&1 | grep -ciE 'uncaught|unhandled|TypeError|ReferenceError|SyntaxError'")
[ "${errs:-0}" = 0 ] || after_lock "$errs errors in the log since the deploy"
echo "0 errors since the deploy"

say "9. Tidy, release"
drop_lock
ssh "$SERVER" "for d in ~/jeevs-claims/fpl-*/; do [ -d \"\$d\" ] && grep -q '^$who ' \"\$d/who\" && rm -rf \"\$d\" && echo \"dropped claim \$(basename \"\$d\")\"; done; true"
say "Live: $version ($summary)"
echo "$pr is for Andy to merge. Live is ahead of main until he does."
echo "Next: picture the changed pages live at 1536 and 412 beside the approved mock."
