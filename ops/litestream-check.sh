#!/usr/bin/env bash
# Proves the R2 backup works: restores each database from R2 into a temp
# directory, runs an integrity check, and compares every table's row count with
# the live database. Counts can differ by a write or two while the apps are
# busy; anything bigger means replication is stuck.
#   ops/litestream-check.sh            # checks this machine's REPLICA_ROOT
#   REPLICA_ROOT=standby ops/litestream-check.sh
set -euo pipefail
OPS_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$OPS_DIR/common.sh"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
status=0

for rel in "${DBS[@]}"; do
  live="$HOME/Documents/$rel"
  copy="$tmp/$(basename "$rel")"
  echo "== $rel"
  if ! "$OPS_DIR/litestream.sh" restore -o "$copy" "$live" >"$tmp/restore.log" 2>&1; then
    echo "  RESTORE FAILED"; sed 's/^/  /' "$tmp/restore.log"; status=1; continue
  fi
  integrity=$(sqlite3 "$copy" 'PRAGMA integrity_check;')
  [[ $integrity == ok ]] || { echo "  INTEGRITY: $integrity"; status=1; }
  [[ -e $live ]] || { echo "  (no live database here to compare with)"; continue; }
  for table in $(sqlite3 "$copy" "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;"); do
    backup_rows=$(sqlite3 "$copy" "SELECT count(*) FROM \"$table\";")
    live_rows=$(sqlite3 -readonly "$live" "SELECT count(*) FROM \"$table\";" 2>/dev/null || echo '?')
    mark=''; [[ $backup_rows == "$live_rows" ]] || mark='  <-- differs'
    printf '  %-28s live %6s   backup %6s%s\n' "$table" "$live_rows" "$backup_rows" "$mark"
  done
done
exit $status
