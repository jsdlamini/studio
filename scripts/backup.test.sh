#!/bin/bash
# Tests backup.sh and fetch-backup.sh against a real Postgres in Docker.
# Uses its own containers and a temporary folder; touches nothing else.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ID="studio-backup-test-$$"
TMP="$(mktemp -d)"
failed=0

finish() {
  docker rm -f "$ID-db" "$ID-run" "$ID-loop" >/dev/null 2>&1
  docker network rm "$ID" >/dev/null 2>&1
  docker run --rm -v "$TMP:/t" postgres:17 bash -c 'rm -rf /t/*' >/dev/null 2>&1
  rm -rf "$TMP"
}
trap finish EXIT

ok() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; failed=1; fi; }
runner() { # name, backups folder, command...
  local name="$1" dir="$2"; shift 2
  docker run -d --init --name "$ID-$name" --network "$ID" -e PGHOST="$ID-db" -e PGUSER=u -e PGPASSWORD=p -e PGDATABASE=studio \
    -e BACKUP_SPARE_BYTES=1000000 -v "$HERE:/scripts:ro" -v "$TMP/assets:/assets:ro" -v "$TMP/$dir:/backups" \
    --entrypoint bash postgres:17 "$@" >/dev/null
}
run() { docker exec "$ID-run" "$@"; }
sql() { docker exec -i "$ID-db" psql -U u -d studio -At -v ON_ERROR_STOP=1; }

mkdir -p "$TMP/assets/p1" "$TMP/home"
head -c 200000 /dev/urandom > "$TMP/assets/p1/figure 1.png"
docker network create "$ID" >/dev/null
docker run -d --name "$ID-db" --network "$ID" -e POSTGRES_USER=u -e POSTGRES_PASSWORD=p -e POSTGRES_DB=studio postgres:17 >/dev/null
for _ in $(seq 60); do docker exec "$ID-db" psql -h 127.0.0.1 -U u -d studio -c 'select 1' >/dev/null 2>&1 && break; sleep 0.5; done
sql >/dev/null <<'SQL'
CREATE TABLE people (id serial PRIMARY KEY, name text UNIQUE);
CREATE TABLE marks (person int REFERENCES people, score numeric, extra jsonb);
INSERT INTO people (name) SELECT 'Student ' || g || ' é' FROM generate_series(1, 5000) g;
INSERT INTO marks SELECT id, id % 101, jsonb_build_object('n', id) FROM people;
SQL
SUM="SELECT md5(string_agg(p::text || m::text, ',' ORDER BY id)) FROM people p JOIN marks m ON m.person = p.id"
before="$(sql <<< "$SUM")"

runner run backups -c 'sleep 600'
runner loop loop /scripts/backup.sh loop

# A good backup.
out="$(run bash /scripts/backup.sh now 2>&1)"; code=$?
first="$(run bash /scripts/backup.sh newest)"
ok "makes a backup and test-restores it" '[ $code = 0 ] && [ -n "$first" ] && grep -q "Test restore worked: 2 tables" <<< "$out"'
ok "checksums match" 'run bash -c "cd /backups/nightly/$first && sha256sum -c SHA256SUMS" >/dev/null'
ok "backups are private, the status is readable" \
  '[ "$(run stat -c %a /backups/nightly /backups/nightly/$first/database.dump /backups/status/last-good | xargs)" = "700 600 644" ]'
ok "leaves nothing behind" '! run test -e /backups/.work && ! run pgrep -x postgres >/dev/null'
good="$(run cat /backups/status/last-good)"

# Copying it to another computer. A stand-in for ssh runs the command here.
mkdir -p "$TMP/bin"
cat > "$TMP/bin/ssh" <<'SH'
#!/bin/bash
while [ "$1" != "someone@server" ]; do shift; done
shift
exec sh -c "$*"
SH
chmod +x "$TMP/bin/ssh"
fetch() { PATH="$TMP/bin:$PATH" DEPLOY_SSH_TARGET=someone@server STUDIO_BACKUP_CONTAINER="$ID-run" STUDIO_BACKUP_DIR="${1:-$TMP/home}" STUDIO_BACKUP_KEEP=2 bash "$HERE/fetch-backup.sh" 2>&1; }
mkdir -p "$TMP/home/2020-01-01_0000" "$TMP/home/2020-01-02_0000" "$TMP/home/my own folder"
out="$(fetch)"
ok "copies the newest backup and checks it" 'grep -q "Copied and checked" <<< "$out" && [ -s "$TMP/home/$first/database.dump" ]'
ok "keeps the set number of copies and other folders" \
  '[ ! -e "$TMP/home/2020-01-01_0000" ] && [ -d "$TMP/home/2020-01-02_0000" ] && [ -d "$TMP/home/my own folder" ]'
ok "does nothing the second time" 'fetch | grep -q "Already here"'
out="$(fetch "$HERE/../data/copies")"
ok "refuses a folder inside the public repository" 'grep -q "outside the repository" <<< "$out"'
rmdir "$HERE/../data/copies" "$HERE/../data" 2>/dev/null

# Failures. None may count as a good backup.
sleep $((61 - 10#$(date +%S))) # names go by the minute
bad() { # message, command...
  local want="$1"; shift
  local text; text="$(run "$@" 2>&1)" && { echo "FAIL accepted: $want"; failed=1; return; }
  ok "refuses: $want" 'grep -q "$want" <<< "$text" && [ "$(run bash /scripts/backup.sh newest)" = "$first" ] && [ "$(run cat /backups/status/last-good)" = "$good" ]'
}
run bash -c 'mkdir -p /tmp/cut /tmp/half
printf "#!/bin/bash\n/usr/lib/postgresql/17/bin/pg_dump \"\$@\" && truncate -s -4000 \"\$3\"\n" > /tmp/cut/pg_dump
printf "#!/bin/bash\n/usr/lib/postgresql/17/bin/pg_dump \"\$@\"; exit 1\n" > /tmp/half/pg_dump
chmod +x /tmp/*/pg_dump'
bad "the database copy does not restore" bash -c 'PATH=/tmp/cut:$PATH bash /scripts/backup.sh now'
bad "could not copy the database" bash -c 'PATH=/tmp/half:$PATH bash /scripts/backup.sh now'
bad "not enough disk space" env BACKUP_SPARE_BYTES=9000000000000000 bash /scripts/backup.sh now
bad "the database does not answer" env PGHOST=127.0.0.1 bash /scripts/backup.sh now
ok "leaves nothing behind after failures" '! run test -e /backups/.work && ! run pgrep -x postgres >/dev/null'

# Old backups: 7 days, then 4 Sundays.
run bash -c 'for i in $(seq 1 60); do mkdir /backups/nightly/$(date -u -d "$i days ago" +%F)_0000; done'
out="$(run bash /scripts/backup.sh now 2>&1)"
kept="$(run bash /scripts/backup.sh list)"
days="$(cut -d_ -f1 <<< "$kept" | sort -ru)"
sundays="$(tail -n +8 <<< "$days" | while read -r d; do date -u -d "$d" +%u; done | xargs)"
ok "keeps 7 days and 4 Sundays" '[ "$(wc -l <<< "$days")" = 11 ] && [ "$sundays" = "7 7 7 7" ] && grep -q "$first" <<< "$kept"'

# The service made its first backup by itself, and only one.
ok "the service backs up at once, then waits for the night" \
  '[ "$(docker exec "$ID-loop" bash /scripts/backup.sh list | wc -l)" = 1 ] && docker exec "$ID-loop" test -s /backups/status/started'
start=$SECONDS; docker stop "$ID-loop" >/dev/null
ok "the service stops quickly" '[ $((SECONDS - start)) -lt 6 ]'

# Restoring for real, with the commands from docs/BACKUPS.md, from the other computer's copy.
sql >/dev/null <<< "DELETE FROM marks; CREATE TABLE added_later (id int);"
docker exec "$ID-db" sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker exec -i "$ID-db" sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < "$TMP/home/$first/database.dump"
ok "a restore brings every row back" '[ "$(sql <<< "$SUM")" = "$before" ]'
mkdir "$TMP/files" && tar -xzf "$TMP/home/$first/files.tgz" -C "$TMP/files"
ok "the uploaded files come back" 'cmp "$TMP/files/p1/figure 1.png" "$TMP/assets/p1/figure 1.png"'

[ $failed = 0 ] && echo "All passed"
exit $failed
