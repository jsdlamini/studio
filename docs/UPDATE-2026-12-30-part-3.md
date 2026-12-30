# Third update of 30 December 2026: instructions for the Pi agent

**Replaced by `docs/UPDATE-2026-12-30-part-4.md`.** Use that file, from its first step, even if you are in the middle of
this one. It covers everything here and pull requests 47 and 48.

Deploy the current `main` to the server. It adds pull request 46, the new look of the emails.
Step 1 tells you whether you also need `docs/UPDATE-2026-12-30-part-2.md`.

You already know the local repository, the remote and how you reach the server. Follow the steps in order.
**Stop and tell the person** if a step fails or a check gives a different answer. Never print the contents of `.env`.
**Never send an email yourself**, not even a test: the person does that.

## What is in this update

- Every email the Studio sends has colour, the logo and a photo. Course emails take the colours of the course.
- The email about the new address, on the dashboard's People page, has New Year wording until 15 January.
- An invitation to a project names the person who sent it.

There is **no database change**, no new setting in `.env` and no new system package.

The person wants to send the New Year email around New Year, so do this update soon.

## 1. Is the second update of 30 December running?

On the server:

```bash
cd /var/www/studio
docker compose ps             # db, studio and sandbox should be running
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM information_schema.tables WHERE table_name IN ('wiserfiles_bin', 'wiserfiles_reports', 'wiserfiles_test_sittings');
SQL
```

- **3**: it is running. Go on with step 2 here.
- **0**: it is not. Follow all of `docs/UPDATE-2026-12-30-part-2.md`, from its first step. It now covers pull request 46
  too, so one deploy brings everything. Then come back and do steps 5 and 6 here. Skip steps 2 to 4.
- **Anything else**: stop and tell the person.

If you were in the middle of the second update, finish it with the newest version of that file, then do steps 5 and 6 here.

## 2. Back up the database first

Make a new backup even if you made one today. Do not go on without a good one.

```bash
cd /var/www/studio
git status --short            # look for local edits: a git deploy throws them away
git rev-parse HEAD | tee "$HOME/studio-before-update-6.commit"
grep '^DEPLOY_' .env | grep -v SSH   # git or registry, and which ref
df -h . "$HOME" "$(docker info -f '{{.DockerRootDir}}')"   # room for a second image and the backup

docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-before-update-6.dump" && echo "backup OK"
ls -lh "$HOME/studio-before-update-6.dump"
docker compose exec -T db pg_restore --list < "$HOME/studio-before-update-6.dump" | grep -c 'TABLE DATA'
```

Go on only if you see `backup OK`, the file is not empty, and the last command prints a number above 0. Copy the backup
off the server. It holds students' details, so keep it private and out of the repository.

In `git` mode, `DEPLOY_GIT_REF` must be `main` or not set.

## 3. Keep the running image

`deploy.sh` deletes untagged images when it finishes, so the old one needs a name:

```bash
docker tag "$(docker inspect -f '{{.Image}}' pdf-saas-studio)" studio-rollback:before-update-6
docker image inspect -f '{{.Id}}' studio-rollback:before-update-6
```

## 4. Deploy

In the local repository, check what will be deployed:

```bash
git fetch origin main
git log --first-parent --oneline 0c168f0..origin/main   # expect pull requests 43, 45 and 46, and nothing else
```

If it lists another pull request, this file does not cover it. Ask the person before you go on.

Then deploy the way you normally do:

- **Build on the server** (`DEPLOY_MODE=git`): run `./deploy.sh` in `/var/www/studio`.
- **Build locally and push** (`DEPLOY_MODE=registry`): pull `main` in the local repository and run
  `./ship.sh --publish --tag "$(git rev-parse --short HEAD)"` there. Do not use `--commit`. `docker-compose.yml` and
  `scripts/` have not changed since the second update.

The old version keeps running during the build. If the build fails, nothing has changed on the site.

## 5. Check it

On the server:

```bash
cd /var/www/studio

# studio and sandbox run the same, new image. If you did steps 2 to 4, it differs from the one kept in step 3.
docker inspect -f '{{.Name}} {{.Image}}' pdf-saas-studio pdf-saas-sandbox

# The app answers, and reaches the database. Expect 200, then 404 (no such code). 500 means a fault.
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'

# Emails load their pictures from this address. Expect https://studio.spanway.si
docker exec pdf-saas-studio printenv NEXT_PUBLIC_SITE_URL

# Everyone can load the pictures, without signing in. Expect 200 and image/..., four times.
for f in logo.png bird.png bird-flying.png new-year.jpg; do
  curl -s -o /dev/null -w "%{http_code} %{content_type} $f\n" "https://studio.spanway.si/email/$f"
done

# The new wording is in the page. Expect 1 or more.
docker exec pdf-saas-studio grep -rl 'New year, new home for Studio' /app/apps/studio/.next/static | wc -l

# No errors.
docker compose logs --since 15m studio | grep -iE 'error|fail' | tail -20
```

If a picture does not give 200, tell the person **not to send any email yet**: it would arrive without its pictures.

## 6. Tell the person

Ask the person to do this, in this order:

1. Reload the dashboard, open **People**, then **Email your most frequent users**, and press **Write to … people**.
   The preview shows fireworks at the top. **Look** changes between Everyday and New Year.
2. Press **Send this one to me** and open the email on a phone and on a computer. This is the first time the new look is
   seen in a real mail app, so check it before anyone else gets it.
3. Send it to the others only when it looks right. That can't be undone.

Also say:

- Resend's free plan stops at 100 emails a day for the whole Studio. Check the plan before a big send.
- After 15 January the ready-made message goes back to its everyday wording by itself.
- No email goes to anyone because of this deploy, unless a lecturer had already turned emails on for a course.

## Going back

Go back only if the site is broken and a quick fix is not possible, and ask the person first. This is for a deploy done
with steps 2 to 4 here. If you used the second update's file, use "Going back" in that file.

```bash
cd /var/www/studio
docker tag studio-rollback:before-update-6 "$(docker inspect -f '{{.Config.Image}}' pdf-saas-studio)"
docker compose up -d --no-build
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'   # expect 404
```

Leave the database alone: this update does not change it. Emails that were already sent in the new look lose their
pictures while the old version runs, but can still be read.

Do not run `./deploy.sh` again until the fault is fixed, because it would deploy `main` again.
