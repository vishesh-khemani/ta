#!/usr/bin/env bash
# Run on the standby Mac once the Mac mini is back. Stops the apps here, makes
# sure R2 (standby/) has every write, waits while you restore the mini from it,
# then points DNS back at the mini's tunnel and shuts the standby down.
set -euo pipefail
OPS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
source "$OPS_DIR/common.sh"
source "$HOME/.config/ta/standby.env"
[[ -n ${PRIMARY_TUNNEL:-} ]] || die "PRIMARY_TUNNEL is empty in ~/.config/ta/standby.env"

echo "Failback takes the apps offline for a few minutes while the mini restores."
confirm "Start failback?" || exit 1

step "Stopping apps here (litestream keeps running)"
pm2 stop "${APPS[@]}" >/dev/null

step "Waiting for the last writes to reach R2 (standby/)"
synced=0
for attempt in 1 2 3 4 5 6; do
  sleep 10
  if out=$(REPLICA_ROOT=standby "$OPS_DIR/litestream-check.sh" 2>&1) && ! grep -q differs <<<"$out"; then
    echo "$out"; synced=1; break
  fi
  echo "$out"
  echo "  not caught up yet (attempt $attempt)"
done
(( synced )) || die "R2 never caught up; apps are stopped here. Check 'pm2 logs litestream', then rerun."
pm2 stop litestream >/dev/null

cat <<EOF

Now, on the Mac mini, in its deploy checkout, run:

    ops/restore-from-standby.sh

and wait until it says every app is ok.
EOF
read -r -p "Press Enter once the mini is healthy (Ctrl-C to stop here) "

step "Pointing DNS back at $PRIMARY_TUNNEL"
for app in "${APPS[@]}"; do
  cloudflared tunnel route dns --overwrite-dns "$PRIMARY_TUNNEL" "$app.$DOMAIN"
done

step "Shutting down the standby"
pm2 delete ta-standby-tunnel litestream "${APPS[@]}" >/dev/null 2>&1 || true

echo
echo "Failed back. The mini serves *.$DOMAIN again."
