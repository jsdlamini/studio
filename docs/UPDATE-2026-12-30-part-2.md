# Second update of 30 December 2026: instructions for the Pi agent

**Start with `docs/UPDATE-2026-12-30-part-3.md`.** Its first step tells you whether you need this file.

Deploy the current `main` to the server. This file replaces `docs/UPDATE-2026-12-30.md` and
`docs/UPDATE-2026-12-29-part-3.md`, and works whether or not you ran either of them. The second update of 29 December
(`docs/UPDATE-2026-12-29-part-2.md`) must already be running. Step 1 checks that.

You already know the local repository, the remote and how you reach the server. Follow the steps in order.
**Stop and tell the person** if a step fails or a check gives a different answer. Never print the contents of `.env`.

## What is in this update

| Pull request | What it brings |
| --- | --- |
| 23 to 33 | The two files this one replaces. Nothing new here if you already ran `docs/UPDATE-2026-12-30.md` |
| 35 | The Studio stays quick with many projects open. Real version history. Unfinished assignment code survives a refresh |
| 36 | **A new `backup` service** that copies the database and files every night, and an alert when the site is down |
| 37 | Deadline and notice emails, and a calendar link. All off until a lecturer turns them on |
| 38 | Supervisor comments and suggested changes, and a check before submitting a paper |
| 39 | Timed tests |
| 40 | Sharing can be taken back, deleted courses and projects wait 30 days in a bin, pictures in ZIPs open |
| 41 | Reports marked on screen, marks sent to the marks table, final marks from CA and the exam |
| 42 | Fits 37 and 40 together with the others |
| 46 | The new look of the emails. Its own checks are in `docs/UPDATE-2026-12-30-part-3.md` |

- **The database changes** by itself, the first time the new version uses it: new tables and columns. No mark, course or
  project is removed. If pull request 33 was not in yet, practicals also become out of 10, so CA goes up.
- No new setting in `.env` is required, and there is no new system package.
- The Terms and Privacy pages are **not** in this update, on purpose. `/terms` and `/privacy` give 404.

## 1. Check the starting point

Read this file in the local repository. Do not pull on the server yet: these commands record what is running now.

On the server:

```bash
cd /var/www/studio
git status --short            # look for local edits: a git deploy throws them away
git rev-parse HEAD | tee "$HOME/studio-before-update-5.commit"
grep '^DEPLOY_' .env | grep -v SSH   # git or registry, and which ref
docker compose ps             # db, studio and sandbox should be running

# Is the second update of 29 December running? Expect 1. Is 33 in already? 1 is yes, 0 is no. Note the answers.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT 'second update', count(*) FROM information_schema.tables WHERE table_name = 'wiserfiles_admin_emails';
SELECT '33 is in', count(*) FROM information_schema.columns WHERE table_name = 'wiserfiles_courses' AND column_name = 'assessment_scheme';
SQL

# Does something back up the Studio already?
crontab -l; sudo -n crontab -l; ls /etc/cron.d /etc/cron.daily; systemctl list-timers --no-pager

# Space for a second image, and for the nightly backups.
df -h . "$HOME" "$(docker info -f '{{.DockerRootDir}}')"
du -sh data/assets
```

- If `second update` is 0, stop and tell the person: this file is not enough.
- In `git` mode, `DEPLOY_GIT_REF` must be `main` or not set. If it is pinned to an old commit, `deploy.sh` deploys that
  commit again.
- If something already backs up the Studio, leave it running and tell the person what it does.
- The disk needs room for a second image of the current size plus a few GB, and for the nightly backups: up to 11 times
  `data/assets`, plus the database. If it has less, ask the person first. `docs/BACKUPS.md` says how to keep fewer.

## 2. Back up the database first

Make a new backup even if you made one for an earlier update. Do not go on without a good one. Pick a time when nobody
is entering marks or writing a test.

```bash
cd /var/www/studio
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-before-update-5.dump" && echo "backup OK"
ls -lh "$HOME/studio-before-update-5.dump"
docker compose exec -T db pg_restore --list < "$HOME/studio-before-update-5.dump" | grep -c 'TABLE DATA'
```

Go on only if you see `backup OK`, the file is not empty, and the last command prints a number above 0.

Back up the uploaded files too:

```bash
docker run --rm -v /var/www/studio/data/assets:/assets:ro alpine tar -cz -C /assets . > "$HOME/studio-before-update-5-assets.tgz" && echo "files OK"
```

Copy both backups off the server. They hold students' details, so keep them private and out of the repository.

Then record what is there now, to compare in step 5:

```bash
cat > "$HOME/studio-count.sql" <<'SQL'
SELECT 'marks', count(*), md5(string_agg(concat_ws('|', session_id, student_id, score, absent), ',' ORDER BY session_id, student_id)) FROM wiserfiles_assessment_marks;
SELECT 'courses', count(*) FROM wiserfiles_courses;
SELECT 'enrolments', count(*) FROM wiserfiles_enrollments;
SELECT 'assignments', count(*) FROM wiserfiles_problem_sets;
SELECT 'projects', count(*) FROM wiserfiles_research_projects;
SELECT 'practicals out of', max_marks, count(*) FROM wiserfiles_group_sessions WHERE kind = 'practical' GROUP BY 2 ORDER BY 2;
SQL
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' < "$HOME/studio-count.sql" | tee "$HOME/studio-before-update-5.count"
```

## 3. Keep the running image

`deploy.sh` deletes untagged images when it finishes, so the old one needs a name:

```bash
docker tag "$(docker inspect -f '{{.Image}}' pdf-saas-studio)" studio-rollback:before-update-5
docker image inspect -f '{{.Id}}' studio-rollback:before-update-5
```

## 4. Deploy

In the local repository, check what will be deployed:

```bash
git fetch origin main
git merge-base --is-ancestor 0c168f0 origin/main && echo "all merged"
git log --first-parent --oneline 0c168f0..origin/main   # expect pull requests 43, 45 and 46, and nothing else
```

If the last command lists another pull request, this file does not cover them. Ask the person before you go on.

Then use the way you normally deploy.

### Build on the server (`DEPLOY_MODE=git`)

Run `./deploy.sh` in `/var/www/studio`.

### Build locally and push (`DEPLOY_MODE=registry`)

The image does not hold `docker-compose.yml` or `scripts/`, and the new backup service needs both. Update them on the
server **first**:

```bash
cd /var/www/studio
git status --short -- docker-compose.yml scripts   # expect nothing. If there are local edits, stop and tell the person
git fetch origin main
git checkout origin/main -- docker-compose.yml scripts
grep -c pdf-saas-backup docker-compose.yml          # expect 1 or more
```

If the folder on the server is not a git checkout, copy `docker-compose.yml` and `scripts/` there from the local
repository instead, after you pull `main`. Keep a copy of the old ones.

Then pull `main` in the local repository and run `./ship.sh --publish --tag "$(git rev-parse --short HEAD)"` there. Do
not use `--commit`.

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

# The new tables, then the new columns. Expect 11, then 12.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM information_schema.tables WHERE table_name IN (
  'wiserfiles_project_versions', 'wiserfiles_project_comments', 'wiserfiles_project_files', 'wiserfiles_bin', 'wiserfiles_bin_rows',
  'wiserfiles_reminder_emails', 'wiserfiles_reminder_prefs', 'wiserfiles_reports', 'wiserfiles_report_comments',
  'wiserfiles_test_sittings', 'wiserfiles_test_answers');
SELECT count(*) FROM information_schema.columns WHERE (table_name, column_name) IN (
  ('wiserfiles_courses', 'assessment_scheme'), ('wiserfiles_courses', 'final_rule'), ('wiserfiles_courses', 'reminder_emails'),
  ('wiserfiles_problem_sets', 'kind'), ('wiserfiles_problem_sets', 'instructions'), ('wiserfiles_problem_sets', 'max_marks'),
  ('wiserfiles_problem_sets', 'mark_item'), ('wiserfiles_problem_sets', 'time_limit_minutes'), ('wiserfiles_course_notices', 'email_at'),
  ('wiserfiles_shared_projects', 'project_id'), ('wiserfiles_project_invites', 'share_id'), ('wiserfiles_project_members', 'via_share'));
SQL

# Nothing was lost. Only the "practicals" lines may differ, and only if 33 was not in before: they then show 10.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' < "$HOME/studio-count.sql" | diff "$HOME/studio-before-update-5.count" - && echo "same as before"

# The new parts are there. Expect 401 three times (404 means the old version is running), then 404 (no such link).
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/research-projects/x/versions
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/bin
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/groups/final?courseId=1'
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/calendar/x.ics

# The pages for them are in the image. Expect 1 or more, three times.
docker exec pdf-saas-studio grep -rl 'Make this a timed test' /app/apps/studio/.next/static | wc -l
docker exec pdf-saas-studio grep -rl 'Check before submitting' /app/apps/studio/.next/static | wc -l
docker exec pdf-saas-studio grep -rl 'Send to marks table' /app/apps/studio/.next/static | wc -l

# The script behind the Excel downloads is in the image. Expect its path.
docker exec pdf-saas-studio ls /app/scripts/roster-export.py

# One connection listens for everyone's edits. Expect 0 or 1, never more.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM pg_stat_activity WHERE query LIKE 'LISTEN studio_collab%';
SQL

# The faster LaTeX updates are in the sandbox. Expect 1 or more, then a path ending in mylatexformat.ltx.
# If only the path is missing, updates still work but are slower: tell the person, and do not go back.
docker exec pdf-saas-sandbox grep -c quickPass /app/scripts/sandbox-runner.mjs
docker exec pdf-saas-sandbox kpsewhich mylatexformat.ltx

# A paper compiles through the sandbox. Expect an "x-latex-engine" line, then %PDF.
curl -s -D - -o /tmp/studio-check.pdf -X POST http://127.0.0.1:3001/api/latex-compile -H 'Content-Type: application/json' \
  -d '{"rootFile":"main.tex","files":[{"path":"main.tex","content":"\\documentclass{article}\\begin{document}Hello\\end{document}"}]}' | grep -i '^x-latex'
head -c 4 /tmp/studio-check.pdf; echo; rm -f /tmp/studio-check.pdf

# No errors about the database, the sandbox or the timers.
docker compose logs --since 15m studio sandbox | grep -iE 'error|fail' | tail -20
```

If a count differs, someone may have worked in the Studio since step 2. Ask the person before you decide it is a fault.

### The nightly backup

The service makes its first backup as soon as it starts. Give it a few minutes, then:

```bash
docker logs pdf-saas-backup            # expect "Test restore worked" and "Backup ... is good"
curl -s http://127.0.0.1:3001/api/health/full    # expect {"ok":true,"database":true,"backup":"ok"}
```

Then do step 4 of `docs/BACKUPS.md`, "Copy the backups off the server". Ask the person first if this computer may keep
copies.

### What the person should look at

Ask the person to sign in, reload every page that was already open, and try these with a test course and a test student:

- **A LaTeX project handed in as a report.** Make an assignment that is a report, and as the student hand in a LaTeX
  project. It becomes a PDF, and the lecturer can comment on it and give it back. This could not be tried before, so do
  it first.
- **A short timed test** of 5 minutes with one question. The clock runs, and the work is handed in at zero.
- In the editor, **Version history** keeps a version with a name, and going back to it works.
- Share a project with a second account. That person can comment, and has no access after **Remove**.
- Delete a test project and put it back from the bin. Download a project with a picture as a ZIP and open the picture.
- In the marks for a course, download the Excel file. Look at the **final marks** tab, without saving.
- On a course page, open **Reminders** and press **Send it to me only**. One email arrives, to the lecturer only.

If `33 is in` was 0 in step 1, also look at the list at the end of step 5 in `docs/UPDATE-2026-12-30.md`.

## 6. Tell the person

First do steps 5 and 6 of `docs/UPDATE-2026-12-30-part-3.md`, about the emails. Then tell the person:

- No student gets an email because of this deploy. A lecturer turns reminders on for each course, or ticks the box on a
  notice. Resend's free plan stops at 100 emails a day for the whole Studio, so check the plan first.
- Final marks count for nothing until a teacher saves the rule. It starts with the exam at 60% and a pass at 50%: check
  both against the university's rules.
- Start with a small practice test before a timed test with a full class.
- Versions that projects lost before this update can't be brought back.
- Anyone signed in who can open a shared project can now comment on it, also through a view-only link.
- Say where both sets of backups are, how big one is, and whether an older backup was already there.
- GitHub now checks the site about every 10 minutes and emails the repository's owner if it is down or a backup is
  missing. Those alerts are public issues, without private details. `docs/BACKUPS.md` says how to send a test.
- The Terms and Privacy pages are still off.

If `33 is in` was 0 in step 1, also say what step 6 of `docs/UPDATE-2026-12-30.md` says, above all that CA is higher.

## Going back

Go back only if the site is broken and a quick fix is not possible, and ask the person first. The versions from before
this update work with the changed database, so **leave the database alone**. This was tested on a sample database.

```bash
cd /var/www/studio
docker tag studio-rollback:before-update-5 "$(docker inspect -f '{{.Config.Image}}' pdf-saas-studio)"
docker compose up -d --no-build
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'   # expect 404
```

Leave `docker-compose.yml` and `scripts/` as they are, so that the nightly backup goes on. While the old version runs:

- **It shows a timed test as an ordinary assignment**, with its questions and no clock. Ask lecturers with one planned to
  move it first.
- Reports, comments, new versions, final marks and the bin don't show. They are kept for when the update goes in again.
- Deleting a course or project is for good again, at once.
- `/api/health/full` is missing, so the alert only checks the home page.
- If `33 is in` was 0 in step 1: ask teachers **not to change the number of practicals or tests in a group**, because in
  that old version lowering it deletes marks. Practicals stay out of 10, and CA follows the usual rule.

The database backup is only for damaged data. If it is ever needed, ask the person first: **everything saved since the
backup is lost.** Stop the app, then use these:

```bash
cd /var/www/studio
docker compose stop studio sandbox backup
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-after-update-5.dump" && echo "kept"
```

```bash
# Only after "kept".
docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < "$HOME/studio-before-update-5.dump" && echo "restore OK"
```

Start everything again with `docker compose up -d --no-build`, only after `restore OK`.

Do not run `./deploy.sh` again until the fault is fixed, because it would deploy `main` again.
