#!/usr/bin/env bash
# Runs litestream with ops/litestream.yml and the R2 settings from
# ~/.config/ta/ops.env. Examples:
#   ops/litestream.sh replicate                          # what pm2 runs
#   ops/litestream.sh databases
#   REPLICA_ROOT=standby ops/litestream.sh restore -o out.db ~/Documents/auth-data/auth.db
# A REPLICA_ROOT set by the caller wins over the one in ops.env.
set -euo pipefail
OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$OPS_DIR/common.sh"

[[ -r $OPS_ENV ]] || die "missing $OPS_ENV (see ops/README.md)"
[[ -x $LITESTREAM_BIN ]] || die "litestream not installed; run ops/install-litestream.sh"
(( $# )) || die "usage: ops/litestream.sh <litestream command> [args]"

caller_root="${REPLICA_ROOT:-}"
set -a; source "$OPS_ENV"; set +a
[[ -n $caller_root ]] && REPLICA_ROOT=$caller_root
: "${R2_BUCKET:?missing in $OPS_ENV}" "${R2_ENDPOINT:?missing in $OPS_ENV}"
: "${R2_ACCESS_KEY_ID:?missing in $OPS_ENV}" "${R2_SECRET_ACCESS_KEY:?missing in $OPS_ENV}"
: "${REPLICA_ROOT:?missing in $OPS_ENV}"
export HOME REPLICA_ROOT

cmd=$1; shift
exec "$LITESTREAM_BIN" "$cmd" -config "$OPS_DIR/litestream.yml" "$@"
