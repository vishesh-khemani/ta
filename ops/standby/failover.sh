#!/usr/bin/env bash
# Run on the standby Mac when the Mac mini is down. Restores the databases from
# the mini's R2 backup, starts every app under pm2, starts this Mac's own
# Cloudflare tunnel, and points every *.visheshk.org hostname at it.
# Undo with ops/standby/failback.sh. Pass -y to skip the confirmation.
set -euo pipefail
[[ ${1:-} == -y ]] && ASSUME_YES=1
SRC_OPS="$(cd "$(dirname "$0")/.." && pwd)"
source "$SRC_OPS/common.sh"

STANDBY_ENV="$HOME/.config/ta/standby.env"
[[ -r $STANDBY_ENV ]] || die "missing $STANDBY_ENV (copy ops/standby/standby.env.example)"
source "$STANDBY_ENV"
for v in JWT_SECRET GH_CLIENT_ID GH_CLIENT_SECRET GH_TOKEN RESEND_API_KEY PRIMARY_TUNNEL STANDBY_TUNNEL STANDBY_DIR REPO_URL; do
  [[ -n ${!v:-} ]] || die "$v is empty in $STANDBY_ENV"
done

step "Preflight"
# Run the apps on the mini's Node major (22): auth's better-sqlite3 9.x doesn't
# build on newer Node. NODE_DIR in standby.env points at it; Homebrew's node@22
# keg is the default.
NODE_DIR="${NODE_DIR:-/opt/homebrew/opt/node@22/bin}"
[[ -x $NODE_DIR/node ]] && PATH="$NODE_DIR:$PATH"
for cmd in git node npm pm2 docker cloudflared sqlite3 curl; do
  command -v "$cmd" >/dev/null || die "$cmd is not installed"
done
[[ $(node -p 'process.versions.node.split(".")[0]') == 22 ]] \
  || die "need Node 22 (brew install node@22, or set NODE_DIR in $STANDBY_ENV)"
NODE_BIN="$(command -v node)"
docker info >/dev/null 2>&1 || die "Docker isn't running; start Docker Desktop"
[[ -r $HOME/.cloudflared/cert.pem ]] || die "run 'cloudflared tunnel login' once first"
[[ -r $OPS_ENV ]] || die "missing $OPS_ENV (copy ops/standby/ops.env.example)"
grep -qx 'REPLICA_ROOT=standby' "$OPS_ENV" || die "$OPS_ENV must set REPLICA_ROOT=standby"
for app in "${APPS[@]}"; do
  port=$(port_of "$app")
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    die "port $port ($app) is already in use; stop local dev servers first"
  fi
done
tunnel_id=$(cloudflared tunnel list -o json -n "$STANDBY_TUNNEL" \
  | node -e 'const t = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(t[0]?.id ?? "")')
[[ -n $tunnel_id ]] || die "no tunnel named $STANDBY_TUNNEL (cloudflared tunnel create $STANDBY_TUNNEL)"
[[ -r $HOME/.cloudflared/$tunnel_id.json ]] || die "missing credentials ~/.cloudflared/$tunnel_id.json"

echo "This restores the mini's databases here and sends all *.$DOMAIN traffic to this Mac."
echo "Only do this if the mini is really down: if it is still serving, its newest writes are lost."
confirm "Fail over to this Mac?" || exit 1

step "Updating the standby checkout in $STANDBY_DIR"
if [[ -d $STANDBY_DIR/.git ]]; then
  git -C "$STANDBY_DIR" pull --ff-only
else
  git clone "$REPO_URL" "$STANDBY_DIR"
fi
OPS_DIR="$STANDBY_DIR/ops"
source "$OPS_DIR/common.sh"   # use the checkout's copy from here on
"$OPS_DIR/install-litestream.sh"

step "Restoring databases from R2 (primary/)"
restore_all primary "pre-failover-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$HOME"/Documents/{code,poll,dash}-data "$HOME/Documents/grade-data/repos" "$HOME/Documents/hw-data"

step "Installing apps"
# Mirrors the "Write .env" steps in .github/workflows/serve-*.yml.
write_env() {
  local app=$1 port url
  port=$(port_of "$app")
  url="https://$app.$DOMAIN"
  case $app in
    auth)  printf 'GH_CLIENT_ID=%s\nGH_CLIENT_SECRET=%s\nJWT_SECRET=%s\nPORT=%s\nCOOKIE_DOMAIN=.%s\n' \
             "$GH_CLIENT_ID" "$GH_CLIENT_SECRET" "$JWT_SECRET" "$port" "$DOMAIN" ;;
    poll)  printf 'APP_URL=%s\nJWT_SECRET=%s\nPORT=%s\nRESEND_API_KEY=%s\n' "$url" "$JWT_SECRET" "$port" "$RESEND_API_KEY" ;;
    hw)    printf 'APP_URL=%s\nJWT_SECRET=%s\nPORT=%s\nGITHUB_TOKEN=%s\nCANVAS_URL=%s\nCANVAS_TOKEN=%s\n' \
             "$url" "$JWT_SECRET" "$port" "$GH_TOKEN" "${CANVAS_URL:-}" "${CANVAS_TOKEN:-}" ;;
    grade) printf 'APP_URL=%s\nJWT_SECRET=%s\nPORT=%s\nGITHUB_TOKEN=%s\n' "$url" "$JWT_SECRET" "$port" "$GH_TOKEN" ;;
    code|dash) printf 'APP_URL=%s\nJWT_SECRET=%s\nPORT=%s\n' "$url" "$JWT_SECRET" "$port" ;;
  esac > "$STANDBY_DIR/apps/$app/.env"
  chmod 600 "$STANDBY_DIR/apps/$app/.env"
}
for app in "${APPS[@]}"; do
  echo "  $app"
  (cd "$STANDBY_DIR/apps/$app" && npm ci --omit=dev --silent)
  write_env "$app"
done
(cd "$STANDBY_DIR/apps/auth" && DB_PATH="$HOME/Documents/auth-data/auth.db" npm run --silent setup-db)

step "Preparing Docker images"
docker pull -q maven:3.9-eclipse-temurin-21
docker build -q -t ta-qemu-arm-cortexm:latest "$STANDBY_DIR/apps/code/server/images/qemu-arm-cortexm"

step "Starting apps"
for app in "${APPS[@]}"; do
  pm2 delete "$app" >/dev/null 2>&1 || true
  # An explicit interpreter, since the pm2 daemon may have started under another Node.
  (cd "$STANDBY_DIR/apps/$app" && pm2 start server/main.mjs --name "$app" --interpreter "$NODE_BIN" >/dev/null)
done
wait_healthy

step "Starting replication to R2 (standby/)"
pm2 delete litestream >/dev/null 2>&1 || true
pm2 start "$OPS_DIR/litestream.sh" --name litestream --interpreter bash --kill-timeout 15000 -- replicate >/dev/null

step "Starting tunnel $STANDBY_TUNNEL"
tunnel_cfg="$HOME/.cloudflared/$STANDBY_TUNNEL.yml"
{
  echo "tunnel: $tunnel_id"
  echo "credentials-file: $HOME/.cloudflared/$tunnel_id.json"
  echo "ingress:"
  for app in "${APPS[@]}"; do
    echo "  - hostname: $app.$DOMAIN"
    echo "    service: http://localhost:$(port_of "$app")"
  done
  echo "  - service: http_status:404"
} > "$tunnel_cfg"
pm2 delete ta-standby-tunnel >/dev/null 2>&1 || true
pm2 start "$(command -v cloudflared)" --name ta-standby-tunnel --interpreter none \
  -- tunnel --no-autoupdate --config "$tunnel_cfg" run >/dev/null
sleep 5

step "Pointing DNS at $STANDBY_TUNNEL"
for app in "${APPS[@]}"; do
  cloudflared tunnel route dns --overwrite-dns "$STANDBY_TUNNEL" "$app.$DOMAIN"
done

pm2 save >/dev/null   # so ops/standby/start.sh can bring everything back after a reboot

step "Checking from outside"
sleep 5
for app in "${APPS[@]}"; do
  if curl -fsS -o /dev/null "https://$app.$DOMAIN/healthz"; then echo "  $app.$DOMAIN ok"
  else echo "  $app.$DOMAIN not answering yet (DNS can take a minute)"; fi
done

cat <<EOF

Failed over. This Mac now serves *.$DOMAIN.
- Keep it awake and plugged in (e.g. run: caffeinate -s &).
- When the mini comes back, stop its apps (pm2 stop all) so nothing runs twice,
  then run ops/standby/failback.sh here.
EOF
