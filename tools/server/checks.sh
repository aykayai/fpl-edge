#!/usr/bin/env bash
# FPL Signals' own checks on the server (Andy, 1 Jan 2027: "start doing
# this"; where alerts go: "Jeevs 09:00"). From ubuntu's crontab every five
# minutes (tools/server/install.sh). Two jobs:
#
# 1. Restart FPL Signals when it is up but no longer working. Docker restarts
#    a container that stops, not one that answers "unhealthy" (its scheduler
#    stopped). Unhealthy at two looks running, with no release under way
#    (~/fpl-deploy.lock), it is restarted, and at most once in six hours: a
#    fault a restart does not cure must not become a restart loop. The same
#    rules as the Jeevs watchdog.
# 2. Once an hour, hand what /api/health found (late feeds, health, the last
#    restart) to Jeevs, whose 09:00 alert says it: the first morning, and
#    again each week it lasts. Names, times and reasons only.
set -u
seen=~/.fpl-unhealthy last=~/.fpl-restarted
now=$(date -u +%FT%TZ)

state=$(docker inspect fpl-signals --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' 2>/dev/null)
if [ "$state" = unhealthy ] && [ ! -d ~/fpl-deploy.lock ]; then
  if [ ! -f "$seen" ]; then touch "$seen"
  elif [ -z "$(find "$last" -mmin -360 2>/dev/null)" ]; then
    echo "$now unhealthy: restarting"
    touch "$last"; rm -f "$seen"
    docker restart -t 20 fpl-signals >/dev/null || echo "$now restart failed"
  fi
else
  rm -f "$seen"
fi

# the hourly report, in the first five minutes of the hour
[ "$(date -u +%M | sed 's/^0//')" -lt 5 ] || exit 0
restart=""; [ -f "$last" ] && restart=$(date -u -r "$last" +%FT%TZ)
health=$(docker exec fpl-signals node -e '
  fetch("http://127.0.0.1:8090/api/health").then(r => r.text()).then(t => process.stdout.write(t), () => process.exit(1))' 2>/dev/null)
# jq is on the host; node is only in the container, which may be the trouble
report=$(printf '%s' "${health:-null}" | jq -c --arg at "$now" --arg docker "${state:-none}" --arg restart "$restart" '
  (if type == "object" then . else {} end) as $h
  | {fpl: {at: $at, answered: ($h | has("ok")), healthy: ($h.ok == true), docker: $docker,
           version: ($h.version // null), restart: (if $restart == "" then null else $restart end),
           late: [($h.late // [])[] | {feed, label, why, since}]}}' 2>/dev/null)
[ -n "$report" ] || exit 0
printf '%s' "$report" | docker exec -i -w /app jeevs python -m jeevs.domains.nightly >/dev/null 2>&1 \
  || echo "$now could not hand the report to Jeevs"
