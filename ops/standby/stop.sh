#!/usr/bin/env bash
# Run on the standby Mac while it's serving (after failover.sh), to pause it,
# e.g. before closing the lid. Stops the tunnel and the apps, waits until R2
# (standby/) has every write, then stops litestream. Every *.visheshk.org site
# is down until ops/standby/start.sh. Pass -y to skip the confirmation.
set -euo pipefail
[[ ${1:-} == -y ]] && ASSUME_YES=1
OPS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
source "$OPS_DIR/common.sh"

grep -qx 'REPLICA_ROOT=standby' "$OPS_ENV" 2>/dev/null || die "run this on the standby Mac (its $OPS_ENV has REPLICA_ROOT=standby)"
command -v pm2 >/dev/null || die "pm2 is not installed"

echo "DNS still points here, so every *.$DOMAIN site is down until you run ops/standby/start.sh."
confirm "Stop serving from this Mac?" || exit 1

step "Stopping the tunnel and the apps (litestream keeps running)"
pm2 stop ta-standby-tunnel "${APPS[@]}" >/dev/null

step "Waiting for the last writes to reach R2 (standby/)"
wait_replicated standby \
  || die "R2 never caught up; litestream is still running. Check 'pm2 logs litestream', then rerun."
pm2 stop litestream >/dev/null

echo
echo "Stopped. Start again with ops/standby/start.sh (not failover.sh: that would restore the mini's older data)."
