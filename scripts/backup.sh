#!/bin/bash
# Nightly backup of the Studio: the database and the uploaded files.
# Runs in the "backup" service of docker-compose.yml.
#
#   backup.sh loop     make a backup every night (what the service runs)
#   backup.sh now      make one backup now
#   backup.sh newest   print the name of the newest good backup
#   backup.sh list     list all good backups
#
# A backup is kept only after it has been restored into an empty, throwaway
# database, so every folder in $BACKUP_DIR/nightly is known to load.
set -euo pipefail
umask 077

SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
ROOT="${BACKUP_DIR:-/backups}"
NIGHTLY="$ROOT/nightly"
WORK="$ROOT/.work"
STATUS="$ROOT/status"
ASSETS="${ASSETS_DIR:-/assets}"
HOUR_UTC="${BACKUP_HOUR_UTC:-0}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
KEEP_WEEKS="${BACKUP_KEEP_WEEKS:-4}"
SPARE_BYTES="${BACKUP_SPARE_BYTES:-1073741824}"

say() { echo "$(date -u '+%Y-%m-%d %H:%M:%S') UTC - $*"; }
fail() { say "BACKUP FAILED: $*" >&2; exit 1; }

# The Studio reads these two files to tell whether backups are running.
mark() {
  date -u +%s > "$STATUS/.$1.new"
  chmod 644 "$STATUS/.$1.new"
  mv "$STATUS/.$1.new" "$STATUS/$1"
}

prepare() {
  mkdir -p "$NIGHTLY" "$STATUS"
  chmod 755 "$STATUS"
}

list_backups() {
  find "$NIGHTLY" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??_????' -printf '%f\n' 2>/dev/null | sort -r
}

# Stops the throwaway database and clears unfinished work, whatever happened.
clean_up() {
  if [ -f "$WORK/check/data/postmaster.pid" ]; then
    gosu postgres pg_ctl -D "$WORK/check/data" -m immediate -w stop >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
}

# Restores the dump into an empty database of its own. The real one is not touched.
# Each step names its own failure, so none can pass unnoticed.
check_dump() {
  local dump="$1" check="$WORK/check" expected found
  chmod 711 "$WORK"
  install -d -o postgres -g postgres -m 700 "$check"
  gosu postgres initdb -D "$check/data" -U postgres --auth=trust --no-sync >/dev/null \
    || fail "could not make the throwaway database"
  gosu postgres pg_ctl -D "$check/data" -w -l "$check/log" \
    -o "-c listen_addresses='' -c unix_socket_directories='$check' -c fsync=off -c shared_buffers=32MB -c maintenance_work_mem=32MB" \
    start >/dev/null || fail "could not start the throwaway database"
  createdb -h "$check" -U postgres restored || fail "could not make the throwaway database"
  pg_restore -h "$check" -U postgres -d restored --no-owner --no-privileges --exit-on-error "$dump" \
    || fail "the database copy does not restore"
  expected="$(pg_restore --list "$dump" | grep -c ' TABLE DATA ' || true)"
  found="$(psql -h "$check" -U postgres -d restored -Atc \
    "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')")" \
    || fail "the restored database does not answer"
  [ "$expected" -gt 0 ] || fail "the database copy holds no tables"
  [ "$found" -ge "$expected" ] || fail "only $found of $expected tables came back"
  say "Test restore worked: $found tables."
}

# Keeps the newest KEEP_DAYS days, then the newest KEEP_WEEKS Sundays before them.
remove_old() {
  local name day last="" days=0 weeks=0 keep=0
  while read -r name; do
    [ -n "$name" ] || continue
    day="${name%%_*}"
    if [ "$day" != "$last" ]; then
      last="$day"
      keep=0
      if [ "$days" -lt "$KEEP_DAYS" ]; then
        days=$((days + 1)); keep=1
      elif [ "$(date -u -d "$day" +%u)" = 7 ] && [ "$weeks" -lt "$KEEP_WEEKS" ]; then
        weeks=$((weeks + 1)); keep=1
      fi
    fi
    if [ "$keep" = 0 ]; then
      say "Removing old backup $name"
      rm -rf "${NIGHTLY:?}/$name"
    fi
  done < <(list_backups)
}

back_up() {
  prepare
  exec 9> "$ROOT/.lock"
  flock -n 9 || fail "another backup is still running"
  trap clean_up EXIT
  clean_up

  local name new db_bytes asset_bytes free need code=0
  name="$(date -u +%Y-%m-%d_%H%M)"
  [ ! -e "$NIGHTLY/$name" ] || fail "$name already exists; wait a minute"
  [ -d "$ASSETS" ] || fail "the uploaded files folder is missing"

  # A backup must never fill the disk the live database is on.
  db_bytes="$(psql -Atc 'SELECT pg_database_size(current_database())')" || fail "the database does not answer"
  asset_bytes="$(du -sb "$ASSETS" | cut -f1)"
  free="$(df --output=avail -B1 "$ROOT" | tail -1 | tr -d ' ')"
  need=$((db_bytes * 2 + asset_bytes + SPARE_BYTES))
  [ "$free" -ge "$need" ] || fail "not enough disk space: $((free / 1048576)) MB free, $((need / 1048576)) MB needed"

  say "Starting backup $name"
  new="$WORK/$name"
  mkdir -p "$new"
  pg_dump -Fc -f "$new/database.dump" || fail "could not copy the database"
  check_dump "$new/database.dump"

  # tar gives 1 when a file changed while it was read, which a live site does.
  tar -czf "$new/files.tgz" -C "$ASSETS" . || code=$?
  [ "$code" -le 1 ] || fail "could not copy the uploaded files"
  tar -tzf "$new/files.tgz" >/dev/null || fail "the copy of the uploaded files does not open"

  (cd "$new" && sha256sum database.dump files.tgz > SHA256SUMS)
  sync
  mv "$new" "$NIGHTLY/$name"
  mark last-good
  say "Backup $name is good: $(du -sh "$NIGHTLY/$name" | cut -f1)"
  remove_old
}

# When the most recent nightly backup should have been made.
last_due() {
  local due
  due="$(date -u -d "$(date -u +%Y-%m-%d) $HOUR_UTC:00" +%s)"
  [ "$due" -le "$(date -u +%s)" ] || due=$((due - 86400))
  echo "$due"
}

loop() {
  prepare
  trap 'exit 0' TERM INT
  mark started
  say "Backups run every night at $HOUR_UTC:00 UTC."
  while true; do
    local last=0 pause=60
    [ ! -s "$STATUS/last-good" ] || last="$(cat "$STATUS/last-good")"
    # Also catches up when the server was off at the usual time.
    if [ "$last" -lt "$(last_due)" ]; then
      # Its own process, so an updated script is used from the next night on.
      bash "$SELF" now || { say "Trying again in an hour."; pause=3600; }
    fi
    sleep "$pause" & wait $!
  done
}

case "${1:-}" in
  loop) loop ;;
  now) back_up ;;
  newest) list_backups | sed -n 1p ;;
  list) list_backups ;;
  *) echo "Usage: backup.sh loop|now|newest|list" >&2; exit 2 ;;
esac
