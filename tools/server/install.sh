#!/usr/bin/env bash
# Puts FPL Signals' own checks in ubuntu's crontab on the server (1 Jan 2027).
# Safe to rerun: the line is replaced, never doubled. Run on the server:
#   bash ~/fpl-signals/tools/server/install.sh
set -eu
line='*/5 * * * * bash $HOME/fpl-signals/tools/server/checks.sh >> $HOME/fpl-checks.log 2>&1 # fpl-checks'
{ crontab -l 2>/dev/null | grep -v '# fpl-checks$' || true; echo "$line"; } | crontab -
crontab -l | grep -c '# fpl-checks$'
