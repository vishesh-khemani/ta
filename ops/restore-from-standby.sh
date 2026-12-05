#!/usr/bin/env bash
# Run on the Mac mini during failback (ops/standby/failback.sh tells you when).
# Replaces the mini's databases with the standby's latest ones from R2
# (standby/), restarts the apps and replication, and checks the backup.
set -euo pipefail
[[ ${1:-} == -y ]] && ASSUME_YES=1
OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$OPS_DIR/common.sh"

grep -qx 'REPLICA_ROOT=primary' "$OPS_ENV" || die "run this on the Mac mini (its $OPS_ENV has REPLICA_ROOT=primary)"
confirm "Replace this Mac's databases with the standby's copy from R2?" || exit 1

step "Stopping apps and replication"
pm2 stop "${APPS[@]}" litestream >/dev/null 2>&1 || true

step "Restoring databases from R2 (standby/)"
restore_all standby "pre-failback-$(date +%Y%m%d-%H%M%S)"

step "Starting apps and replication"
pm2 restart "${APPS[@]}" litestream >/dev/null
wait_healthy
pm2 save >/dev/null

step "Checking the primary/ backup matches (in 15s)"
sleep 15
if ! "$OPS_DIR/litestream-check.sh"; then
  cat <<EOF

The primary/ backup doesn't match the restored databases. Litestream may still be
holding on to the mini's pre-outage history. Fix: in the Cloudflare dashboard,
delete everything under primary/ in the R2 bucket, then 'pm2 restart litestream'
and rerun ops/litestream-check.sh.
EOF
fi
echo
echo "Mini restored. Go back to the standby and press Enter."
