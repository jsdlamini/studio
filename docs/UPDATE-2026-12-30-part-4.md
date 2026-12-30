# Fourth update of 30 December 2026: instructions for the Pi agent

Deploy the current `main` to the server. **Use only this file.** The second update of 30 December
(`docs/UPDATE-2026-12-30-part-2.md`) is already live. This file replaces `docs/UPDATE-2026-12-30-part-3.md`, and works
whether you ran that one, stopped halfway or never started it.

You already know the local repository, the remote and how you reach the server. Follow the steps in order.
**Stop and tell the person** if a step fails or a check gives a different answer. Never print the contents of `.env`.
**Never send an email yourself**, not even a test: the person does that.

## What is in this update

| Pull request | What it brings |
| --- | --- |
| 46 | The new look of the emails, with New Year wording for the email about the new address |
| 47 | Emails to the people who can edit a paper when someone comments on it. **On from the start** |
| 48 | Multiple choice questions in timed tests, marked automatically |

- **The database changes** by itself, the first time the new version uses it: one new table and three new columns.
  Nothing that exists is changed or removed.
- There is no new setting in `.env` and no new system package. `docker-compose.yml` and `scripts/` have not changed
  since the second update.

Choose a time when no timed test is being written.

## 1. Check that the second update is running

On the server:

```bash
cd /var/www/studio
docker compose ps             # db, studio, sandbox and backup should be running
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM information_schema.tables WHERE table_name IN ('wiserfiles_bin', 'wiserfiles_reports', 'wiserfiles_test_sittings');
SELECT 'being written now', count(*) FROM wiserfiles_test_sittings WHERE started_at IS NOT NULL AND handed_in_at IS NULL AND ends_at > NOW();
SQL
```

Expect `3`, then `being written now|0`. If students are writing a test, wait until they finish. If the first answer is
not 3, or there is an error, stop and tell the person.

## 2. Back up the database first

Make a new backup even if you made one today. Do not go on without a good one.

```bash
cd /var/www/studio
git status --short            # look for local edits: a git deploy throws them away
git rev-parse HEAD | tee "$HOME/studio-before-update-7.commit"
grep '^DEPLOY_' .env | grep -v SSH   # git or registry, and which ref
df -h . "$HOME" "$(docker info -f '{{.DockerRootDir}}')"   # room for a second image and the backup

docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-before-update-7.dump" && echo "backup OK"
ls -lh "$HOME/studio-before-update-7.dump"
docker compose exec -T db pg_restore --list < "$HOME/studio-before-update-7.dump" | grep -c 'TABLE DATA'
```

Go on only if you see `backup OK`, the file is not empty, and the last command prints a number above 0. Copy the backup
off the server. It holds students' details, so keep it private and out of the repository.

Then count what is there, to compare after the deploy:

```bash
cat > "$HOME/studio-count-7.sql" <<'SQL'
SELECT 'courses', count(*) FROM wiserfiles_courses;
SELECT 'assignments', count(*) FROM wiserfiles_problem_sets;
SELECT 'assignment work', count(*) FROM wiserfiles_assignment_work;
SELECT 'test answers', count(*) FROM wiserfiles_test_answers;
SELECT 'projects', count(*) FROM wiserfiles_research_projects;
SELECT 'comments', count(*) FROM wiserfiles_project_comments;
SQL
cd /var/www/studio
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' < "$HOME/studio-count-7.sql" | tee "$HOME/studio-before-update-7.count"
```

In `git` mode, `DEPLOY_GIT_REF` must be `main` or not set.

## 3. Keep the running image

`deploy.sh` deletes untagged images when it finishes, so the old one needs a name:

```bash
docker tag "$(docker inspect -f '{{.Image}}' pdf-saas-studio)" studio-rollback:before-update-7
docker image inspect -f '{{.Id}}' studio-rollback:before-update-7
```

## 4. Deploy

In the local repository, check what will be deployed:

```bash
git fetch origin main
git merge-base --is-ancestor 6c207d6 origin/main && echo "all merged"
git log --first-parent --oneline 6c207d6..origin/main   # expect only the pull request that added this file
```

If the last command lists another pull request, this file does not cover it. Ask the person before you go on.

Then deploy the way you normally do:

- **Build on the server** (`DEPLOY_MODE=git`): run `./deploy.sh` in `/var/www/studio`.
- **Build locally and push** (`DEPLOY_MODE=registry`): pull `main` in the local repository and run
  `./ship.sh --publish --tag "$(git rev-parse --short HEAD)"` there. Do not use `--commit`.

The old version keeps running during the build. If the build fails, nothing has changed on the site.

## 5. Check it

On the server:

```bash
cd /var/www/studio

# studio and sandbox run the same, new image. The two lines must match each other
# and differ from the image kept in step 3.
docker inspect -f '{{.Name}} {{.Image}}' pdf-saas-studio pdf-saas-sandbox

# The app answers. Expect 200. This does not touch the database.
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health

# The database changes ran. Expect 404 (no such code). 500 means they failed. Run this before the next checks.
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'

# The new table, then the new columns. Expect 1, then 3.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM information_schema.tables WHERE table_name = 'wiserfiles_comment_emails';
SELECT count(*) FROM information_schema.columns WHERE (table_name, column_name) IN (
  ('wiserfiles_project_comments', 'email_at'), ('wiserfiles_reminder_prefs', 'comment_emails'), ('wiserfiles_challenges', 'choices'));
SQL

# Nothing was lost.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' < "$HOME/studio-count-7.sql" | diff "$HOME/studio-before-update-7.count" - && echo "same as before"

# The new parts are in the pages. Expect 1 or more, three times.
docker exec pdf-saas-studio grep -rl 'New year, new home for Studio' /app/apps/studio/.next/static | wc -l
docker exec pdf-saas-studio grep -rl 'Email me about new comments on my papers' /app/apps/studio/.next/static | wc -l
docker exec pdf-saas-studio grep -rl 'multiple choice' /app/apps/studio/.next/static | wc -l

# Emails load their pictures from this address. Expect https://studio.spanway.si
docker exec pdf-saas-studio printenv NEXT_PUBLIC_SITE_URL

# Everyone can load the pictures, without signing in. Expect 200 and image/..., four times.
for f in logo.png bird.png bird-flying.png new-year.jpg; do
  curl -s -o /dev/null -w "%{http_code} %{content_type} $f\n" "https://studio.spanway.si/email/$f"
done

# The nightly backup still runs. Expect {"ok":true,"database":true,"backup":"ok"}
curl -s http://127.0.0.1:3001/api/health/full; echo

# No errors about the database, the sandbox or the timers.
docker compose logs --since 15m studio sandbox | grep -iE 'error|fail' | tail -20
```

If a count is higher, someone may have worked in the Studio since step 2. If one is lower, ask the person before you
decide it is a fault. If a picture does not give 200, tell the person **not to send any email yet**: it would arrive
without its pictures.

## 6. Tell the person

Ask the person to reload every page that was already open, and then to try these:

1. **The New Year email.** On the dashboard, open **People**, then **Email your most frequent users**, and press
   **Write to … people**. Press **Send this one to me** and look at it on a phone and on a computer. Send it to the others
   only when it looks right. That can't be undone. After 15 January the wording goes back to everyday by itself.
2. **A comment email.** Share a test paper with a second account, and comment on it from there. Close the paper in the
   first account. The email comes after about 10 quiet minutes.
3. **A short timed test with a multiple choice question.** Sit it as a test student, and look at the results after it
   closes.
4. If it was not done after the second update: hand in a LaTeX project as a report, as a test student.

Also say:

- **Emails about comments are on for everyone who can edit a shared paper.** Each person can turn them off in the
  comments panel, or with the link in the email. Comments from before this update are not emailed. One person gets at most
  one such email an hour for each paper.
- They count towards Resend's limit, which on the free plan is 100 emails a day for the whole Studio. Check the plan
  before the New Year email goes to many people.
- In a question with several right answers, each wrong tick takes a right one away.
- Results of every timed test now wait until students with extra time have finished too.
- The Terms and Privacy pages are still off.

## Going back

Go back only if the site is broken and a quick fix is not possible, and ask the person first. The version from before
this update works with the changed database, so **leave the database alone**. This was tested on a sample database.

First check that no test with multiple choice questions is open or waiting for its marks. Expect 0:

```bash
cd /var/www/studio
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM wiserfiles_test_answers a JOIN wiserfiles_challenges c ON c.id = a.challenge_id
WHERE c.test_mode = 'choice' AND a.marked_at IS NULL;
SQL
```

If it is not 0, tell the person before you go on: **the old version can't mark those answers and would give them no
marks.**

```bash
cd /var/www/studio
docker tag studio-rollback:before-update-7 "$(docker inspect -f '{{.Config.Image}}' pdf-saas-studio)"
docker compose up -d --no-build
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'   # expect 404
```

While the old version runs, lecturers must not open a test that has multiple choice questions, because it shows them as
code exercises. No emails about comments go out.

The database backup is only for damaged data. If it is ever needed, ask the person first: **everything saved since the
backup is lost.** Stop the app, then use these:

```bash
cd /var/www/studio
docker compose stop studio sandbox backup
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-after-update-7.dump" && echo "kept"
```

```bash
# Only after "kept".
docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < "$HOME/studio-before-update-7.dump" && echo "restore OK"
```

Start everything again with `docker compose up -d --no-build`, only after `restore OK`.

Do not run `./deploy.sh` again until the fault is fixed, because it would deploy `main` again.
