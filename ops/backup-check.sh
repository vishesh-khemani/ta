#!/usr/bin/env bash
# Hourly backup check on the Mac mini (pm2 runs it on a cron schedule; see
# serve-litestream.yml). Restores every database from R2 with
# litestream-check.sh and reports to Healthchecks.io:
#   - success ping when every backup restores, passes its integrity check and
#     matches the live row counts;
#   - /fail ping (with the check's output) otherwise.
# Healthchecks alerts on a failure ping, and also when pings stop arriving
# (the mini, pm2 or this job is down). BACKUP_PING_URL comes from ops.env;
# without it the check still runs and exits non-zero on failure.
set -uo pipefail
OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$OPS_DIR/common.sh"
[[ -r $OPS_ENV ]] && BACKUP_PING_URL="$(grep -E '^BACKUP_PING_URL=' "$OPS_ENV" | cut -d= -f2-)"

ping_hc() {  # ping_hc [suffix] [body]
  [[ -n ${BACKUP_PING_URL:-} ]] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "${2:-}" "$BACKUP_PING_URL${1:-}" \
    || echo "warning: could not reach Healthchecks" >&2
}

run_check() {
  out=$("$OPS_DIR/litestream-check.sh" 2>&1)
  local status=$?
  echo "$out"
  (( status == 0 )) && ! grep -q differs <<<"$out"
}

ping_hc /start
# A write landing between the restore and the live count can make one table
# differ for a moment, so a mismatch gets a second chance before it counts.
if run_check || { echo "retrying in 60s"; sleep 60; run_check; }; then
  ping_hc '' "$out"
  echo "backup check ok"
else
  ping_hc /fail "$out"
  echo "backup check FAILED" >&2
  exit 1
fi
