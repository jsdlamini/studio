# Backups and the site alert

- **Backup:** the `backup` service copies the database and the uploaded files every night at 00:00 UTC. It restores each
  copy into an empty, throwaway database first, and keeps it only if that works. It keeps the last 7 days and the 4
  Sundays before them, in `/var/www/studio/data/backups/nightly` on the server.
- **Copy off the server:** `scripts/fetch-backup.sh` brings the newest backup to another computer.
- **Alert:** GitHub runs `.github/workflows/watch-site.yml` about every 10 minutes. If the site or its database does not
  answer, or no good backup was made for 30 hours, it opens an issue assigned to the repository owner, and GitHub emails
  them. The issue closes itself when the fault is over.

Backups hold students' details. Keep them private. This repository and its issues are public, so never put a backup,
a log or a name in either.

## Set up: instructions for the Pi agent

Do this once, as part of the first deploy that has the `backup` service. Follow that update's own file for the deploy
itself, including its backup before the deploy. **Stop and tell the person** if a check gives a different answer.

### 1. Before the deploy, look for a backup that already exists

On the server:

```bash
crontab -l; sudo -n crontab -l; ls /etc/cron.d /etc/cron.daily; systemctl list-timers --no-pager
docker ps -a --format '{{.Names}} {{.Image}}' | grep -i backup
cd /var/www/studio
du -sh data/assets; df -h data
```

- If something already backs up the Studio, tell the person what it does and where it keeps the copies. Leave it running.
- The backups need up to 11 times the size of `data/assets`, plus the database. If the disk has less than that free, ask
  the person before you go on. `BACKUP_KEEP_DAYS` and `BACKUP_KEEP_WEEKS` in `.env` lower the number kept.

### 2. Deploy

Deploy in the usual way. In `registry` mode the server's own `docker-compose.yml` and `scripts/` must be updated too,
because the image does not hold them. Check on the server before you run `deploy.sh` there. Expect 1 or more:

```bash
grep -c pdf-saas-backup /var/www/studio/docker-compose.yml
```

### 3. Check it

The service makes its first backup as soon as it starts. Give it a few minutes, then:

```bash
docker logs pdf-saas-backup            # expect "Test restore worked" and "Backup ... is good"
docker exec pdf-saas-backup bash /scripts/backup.sh list          # expect one name
curl -s http://127.0.0.1:3001/api/health/full                     # expect {"ok":true,"database":true,"backup":"ok"}
curl -s https://studio.spanway.si/api/health/full                 # expect the same
```

### 4. Copy the backups off the server

Backups on the server are lost with the server. Ask the person if this computer may keep a copy of the newest 14, which
hold students' details. If they agree, run this in the local repository. It uses the `DEPLOY_SSH_*` settings in `.env`,
as `ship.sh` does, and the server user must be able to run `docker`.

```bash
./scripts/fetch-backup.sh              # expect "Copied and checked"
./scripts/fetch-backup.sh              # expect "Already here"
```

Then schedule it every 3 hours with this computer's own scheduler (cron, launchd or Task Scheduler). It does nothing
when the newest backup is already there, so a computer that was off overnight catches up. The key must work without a
password prompt. Copies go to `~/studio-backups`; set `STUDIO_BACKUP_DIR` for another place, outside the repository.
Run the scheduled job once by hand and check that it worked. No alert covers this copy, so look at the folder's newest
date now and then.

### 5. Tell the person

Say where both sets of backups are, how big one is, and whether an older backup system was already there.

## If a backup is missing

```bash
docker ps -a --filter name=pdf-saas-backup    # is it running?
docker logs --tail 50 pdf-saas-backup         # "BACKUP FAILED:" gives the reason
docker exec pdf-saas-backup bash /scripts/backup.sh now    # try again
```

After a failure it tries again every hour by itself. Older good backups stay. It refuses to start when the disk is too
full, so that it can never stop the live database.

## Restore

This replaces everything in the live database with the backup. **Everything saved since then is lost, so ask the person
first**, and use it only when data is damaged or gone.

```bash
cd /var/www/studio
docker exec pdf-saas-backup bash /scripts/backup.sh list
NAME=2026-12-30_0000        # the one to restore

# Keep the present state first, even if it is damaged.
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-before-restore.dump" && echo "kept"

# Copy the backup out and check it. Expect two lines ending in OK.
mkdir -p -m 700 "$HOME/studio-restore"
docker exec pdf-saas-backup tar -cf - -C "/backups/nightly/$NAME" . | tar -xf - -C "$HOME/studio-restore"
(cd "$HOME/studio-restore" && sha256sum -c SHA256SUMS)

docker compose stop studio backup
docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < "$HOME/studio-restore/database.dump" && echo "restore OK"
```

Only if uploaded files are missing too, put them back. This adds files and replaces those with the same name:

```bash
docker run --rm -i -v /var/www/studio/data/assets:/assets alpine sh -c 'tar -xz -C /assets && chown -R 1001:1001 /assets' < "$HOME/studio-restore/files.tgz"
```

Start again only after `restore OK`, then check:

```bash
docker compose up -d --no-build
curl -s http://127.0.0.1:3001/api/health/full
```

On a new server, set up the Studio as usual, copy a backup folder from the other computer to `$HOME/studio-restore`, and
start from the `sha256sum` line. The `.env` file is **not** in the backups. Keep a private copy of it: without its
`ENCRYPTION_KEY`, saved GitHub connections can't be read.

## The alert

- To test it, open **Actions**, **Watch the site**, **Run workflow**, and tick **Send a test alert**. An email should come
  from GitHub. If none does, check **Settings**, **Notifications** on GitHub.
- GitHub sometimes starts scheduled runs late, so an alert can take 10 to 30 minutes.
- GitHub stops scheduled runs in a public repository after 60 days without any change to it, and emails first. The
  **Enable workflow** button on the same page starts them again.
- For planned work on the server, use **Disable workflow** there, and enable it again afterwards.
