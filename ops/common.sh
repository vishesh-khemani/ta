# Shared definitions for the ops scripts. Source it; don't run it.

# The databases Litestream replicates, relative to ~/Documents.
# Keep in sync with ops/litestream.yml.
DBS=(auth-data/auth.db hw-data/courses.db grade-data/grade.db)

# Every app's pm2 name, in deploy order (auth first), and its port.
# (A function, not an associative array: macOS ships bash 3.2.)
APPS=(auth hw code grade poll dash)
port_of() {
  case $1 in
    auth) echo 3003 ;; poll) echo 3004 ;; code) echo 3005 ;;
    hw) echo 3006 ;; grade) echo 3007 ;; dash) echo 3008 ;;
    *) die "unknown app $1" ;;
  esac
}

DOMAIN="${DOMAIN:-visheshk.org}"
OPS_ENV="${TA_OPS_ENV:-$HOME/.config/ta/ops.env}"
LITESTREAM_BIN="${LITESTREAM_BIN:-$HOME/.local/bin/litestream}"

die() { echo "error: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

confirm() {
  [[ ${ASSUME_YES:-} == 1 ]] && return 0
  local reply
  read -r -p "$1 [y/N] " reply
  [[ $reply == [yY]* ]]
}

# Waits up to 60s for every app's /healthz on localhost.
wait_healthy() {
  local app tries port
  for app in "${APPS[@]}"; do
    tries=0
    port=$(port_of "$app")
    until curl -fsS -o /dev/null "http://localhost:$port/healthz"; do
      (( ++tries > 60 )) && die "$app is not answering on port $port (pm2 logs $app)"
      sleep 1
    done
    echo "  $app ok"
  done
}

# Waits up to a minute for R2 (the given replica root) to hold every write to
# the databases, using litestream-check.sh. Fails if it never catches up.
wait_replicated() {
  local root=$1 attempt out
  for attempt in 1 2 3 4 5 6; do
    sleep 10
    if out=$(REPLICA_ROOT=$root "$OPS_DIR/litestream-check.sh" 2>&1) && ! grep -q differs <<<"$out"; then
      echo "$out"; return 0
    fi
    echo "$out"
    echo "  not caught up yet (attempt $attempt)"
  done
  return 1
}

# Moves a database and its -wal/-shm files aside with the given suffix.
move_db_aside() {
  local db=$1 suffix=$2 f
  for f in "$db" "$db-wal" "$db-shm"; do
    [[ -e $f ]] && mv "$f" "$f.$suffix"
  done
  return 0
}

# Restores every database from the given replica root (primary or standby),
# moving any existing copy aside first.
restore_all() {
  local root=$1 suffix=$2 rel db
  for rel in "${DBS[@]}"; do
    db="$HOME/Documents/$rel"
    mkdir -p "$(dirname "$db")"
    move_db_aside "$db" "$suffix"
    echo "  restoring $rel from $root/"
    REPLICA_ROOT=$root "$OPS_DIR/litestream.sh" restore -o "$db" "$db" \
      || die "restore of $rel failed (old copy kept as $db.$suffix)"
  done
}
