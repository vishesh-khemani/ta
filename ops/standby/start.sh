#!/usr/bin/env bash
# Run on the standby Mac to resume serving after ops/standby/stop.sh or a
# reboot. Starts litestream, the apps and the tunnel that failover.sh set up,
# with the databases as they are here. It never restores from R2 and never
# touches DNS, so it only resumes a failover; it can't start one.
set -euo pipefail
OPS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
source "$OPS_DIR/common.sh"

PROCS=(litestream ta-standby-tunnel "${APPS[@]}")

grep -qx 'REPLICA_ROOT=standby' "$OPS_ENV" 2>/dev/null || die "run this on the standby Mac (its $OPS_ENV has REPLICA_ROOT=standby)"
for cmd in pm2 docker curl lsof; do
  command -v "$cmd" >/dev/null || die "$cmd is not installed"
done
docker info >/dev/null 2>&1 || die "Docker isn't running; start Docker Desktop (the code app needs it)"

# pm2 status of a process, or nothing if pm2 doesn't know it.
status_of() {
  pm2 jlist 2>/dev/null | node -e '
    const list = JSON.parse(require("fs").readFileSync(0, "utf8") || "[]");
    const p = list.find(p => p.name === process.argv[1]);
    if (p) console.log(p.pm2_env.status);' "$1"
}

step "Preflight"
missing=()
for p in "${PROCS[@]}"; do [[ -n $(status_of "$p") ]] || missing+=("$p"); done
if (( ${#missing[@]} )); then
  # After a reboot pm2 starts empty; bring back the list failover.sh saved.
  echo "  pm2 doesn't know ${missing[*]}; trying 'pm2 resurrect'"
  pm2 resurrect >/dev/null 2>&1 || true
  for p in "${missing[@]}"; do
    [[ -n $(status_of "$p") ]] || die "pm2 has no $p. If this Mac isn't serving yet, run ops/standby/failover.sh instead."
  done
fi
for app in "${APPS[@]}"; do
  [[ $(status_of "$app") == online ]] && continue
  port=$(port_of "$app")
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    die "port $port ($app) is already in use; stop local dev servers first"
  fi
done

step "Starting replication to R2 (standby/)"
pm2 start litestream >/dev/null

step "Starting apps"
pm2 start "${APPS[@]}" >/dev/null
wait_healthy

step "Starting the tunnel"
pm2 start ta-standby-tunnel >/dev/null
pm2 save >/dev/null

step "Checking from outside (the tunnel can take a few seconds to connect)"
sleep 5
for app in "${APPS[@]}"; do
  ok=0
  for _ in 1 2 3 4 5 6; do
    curl -fsS -o /dev/null "https://$app.$DOMAIN/healthz" && { ok=1; break; }
    sleep 5
  done
  if (( ok )); then echo "  $app.$DOMAIN ok"
  else echo "  $app.$DOMAIN not answering yet (pm2 logs ta-standby-tunnel)"; fi
done

echo
echo "Serving again. Keep this Mac awake and plugged in."
