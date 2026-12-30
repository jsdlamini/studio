# Second update of 29 December 2026: instructions for the Pi agent

> **Already deployed?** Then use the next file, `docs/UPDATE-2026-12-29-part-3.md`, for what came after it. If this update
> is not deployed yet, stop and tell the person: `main` now holds more than this file covers.

Deploy the current `main` to the server. **Use only this file.** It covers pull requests 2 to 19, so it works whether or
not you already deployed the first update (`docs/UPDATE-2026-12-29.md`, pull requests 2 to 8). If you did not, skip that
file and do everything here, once.

You already know the local repository, the remote and how you reach the server. Follow the steps in order.
**Stop and tell the person** if a step fails or a check gives a different answer. Never print the contents of `.env`.

## What is in this update

| Pull request | What it brings | What it needs from the deploy |
| --- | --- | --- |
| 2 to 8 | The first update: course photos, course cycles, mark entry, editor fixes, paper suggestions | Changes the database, if not deployed yet |
| 10 | The blank History page is gone. `/history` opens the home page | Nothing extra |
| 11 | Numbers and tables from code in papers, C++ memory checks, projects with their own fonts | New, larger image for **both** `studio` and `sandbox` |
| 12 | The blank area when scrolling is fixed. New footer | Nothing extra |
| 13 | Contests is a full page | Nothing extra |
| 14, 16 | Your projects shows at once. Adding a picture keeps the project's other pictures | Nothing extra |
| 15 | New admin dashboard with correct numbers | One new database index |
| 17 | Two rounds of student warning emails no longer block each other | Nothing extra |
| 18 | The old PDF tools are gone from the admin dashboard | Nothing extra |
| 19 | Admins can email the most frequent users about the new addresses | One new table. Sending needs Resend, see step 1 |

- No new setting in `.env` is required. `CROSSREF_MAILTO` is optional: leave it unless the person gives you an address.
- The app changes the database by itself, on the first request that needs it. There is no migration command to run.

## 1. Check the starting point

Read this file in the local repository. Do not pull on the server yet: these commands record what is running now.

On the server:

```bash
cd /var/www/studio
git status --short            # look for local edits: a git deploy throws them away
git rev-parse HEAD | tee "$HOME/studio-before-update-2.commit"
grep '^DEPLOY_' .env | grep -v SSH   # git or registry, and which ref
docker compose ps             # db, studio and sandbox should be running
df -h . "$HOME" "$(docker info -f '{{.DockerRootDir}}')"   # the old and new images are kept side by side

# Was the first update deployed? 1 is yes, 0 is no. Going back depends on this.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL' | tee "$HOME/studio-first-update-was-in.txt"
SELECT count(*) FROM information_schema.columns WHERE table_name = 'wiserfiles_collab_presence' AND column_name = 'file_path';
SQL
```

- Emails need two settings that should already be in `.env`. This prints only whether the key is there, and the sender:
  `grep -q '^RESEND_API_KEY=.' .env && echo "key is set"; grep '^RESEND_FROM_EMAIL=' .env`.
  The sender must be an address at `spanway.si`. No sender line is fine too, because that is the default. If the key is
  missing or the sender is an old address, tell the person. The rest of the update works without it.
- In `git` mode, `DEPLOY_GIT_REF` must be `main` or not set. If it is pinned to an old commit, `deploy.sh` deploys that
  commit again.
- The new image is bigger, because it adds XeLaTeX and LuaLaTeX. If the disk cannot hold a second image of the current
  size plus a few GB, stop and tell the person.
- If the running version is older than commit `037415d` (27 December), do the "Before deploying" part of
  `docs/UPGRADE-learn-security.md` as well.

## 2. Back up the database first

Make a new backup even if you made one for the first update. Do not go on without a good one. Pick a quiet time: if the
backup has to be restored, work saved after it is lost.

```bash
cd /var/www/studio
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-before-update-2.dump" && echo "backup OK"
ls -lh "$HOME/studio-before-update-2.dump"
docker compose exec -T db pg_restore --list < "$HOME/studio-before-update-2.dump" | grep -c 'TABLE DATA'
```

Go on only if you see `backup OK`, the file is not empty, and the last command prints a number above 0.

Back up the uploaded files too:

```bash
docker run --rm -v /var/www/studio/data/assets:/assets:ro alpine tar -cz -C /assets . > "$HOME/studio-before-update-2-assets.tgz" && echo "files OK"
```

Copy both backups off the server. They hold students' details, so keep them private and out of the repository.

## 3. Keep the running image

`deploy.sh` deletes untagged images when it finishes, so the old one needs a name:

```bash
docker tag "$(docker inspect -f '{{.Image}}' pdf-saas-studio)" studio-rollback:before-update-2
docker image inspect -f '{{.Id}}' studio-rollback:before-update-2
```

## 4. Deploy

In the local repository, check what will be deployed:

```bash
git fetch origin main
git merge-base --is-ancestor 4fbb436 origin/main && echo "all merged"
git log --first-parent --oneline 4fbb436..origin/main   # expect nothing, or only changes to this file
```

If the last command lists other pull requests, this file does not cover them. Ask the person before you go on.

Then use the way you normally deploy:

- **Build on the server** (`DEPLOY_MODE=git`): run `./deploy.sh` in `/var/www/studio`.
- **Build locally and push** (`DEPLOY_MODE=registry`): pull `main` in the local repository, then run
  `./ship.sh --publish --tag "$(git rev-parse --short HEAD)"` there. Do not use `--commit`.

The build takes longer than usual, because the LaTeX layer is downloaded again. The old version keeps running during the
build. If the build fails, nothing has changed on the site.

## 5. Check it

On the server:

```bash
cd /var/www/studio

# Both containers run the same, new image. The two lines must match each other
# and differ from the image kept in step 3.
docker inspect -f '{{.Name}} {{.Image}}' pdf-saas-studio pdf-saas-sandbox

# The app answers. Expect 200. This does not touch the database.
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health

# The database changes ran. Expect 404 (no such code). 500 means they failed.
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'

# Expect 5, then 2.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM information_schema.columns WHERE (table_name, column_name) IN (
  ('wiserfiles_courses', 'photo_at'), ('wiserfiles_courses', 'period'), ('wiserfiles_courses', 'sign_emails'),
  ('wiserfiles_group_sessions', 'max_set'), ('wiserfiles_collab_presence', 'file_path'));
SELECT count(*) FROM pg_indexes WHERE indexname IN ('wiserfiles_analytics_created_idx', 'wiserfiles_admin_emails_user_idx');
SQL

# The new Contests page. Expect 200. The old History address goes home. Expect 307.
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/contests
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/history

# The old PDF tool helper is gone. Expect 404.
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/smart-intake

# A paper that picks its font, through the sandbox. Expect "x-latex-engine: XeLaTeX", then %PDF.
curl -s -D - -o /tmp/studio-check.pdf -X POST http://127.0.0.1:3001/api/latex-compile -H 'Content-Type: application/json' \
  -d '{"rootFile":"main.tex","files":[{"path":"main.tex","content":"\\documentclass{article}\\usepackage{fontspec}\\setmainfont{Liberation Serif}\\begin{document}Hello\\end{document}"}]}' | grep -i '^x-latex'
head -c 4 /tmp/studio-check.pdf; echo; rm -f /tmp/studio-check.pdf

# A C++ program with the new memory checks. Expect C++ OK.
docker exec -i -u app pdf-saas-sandbox sh -c 'd=$(mktemp -d) && cd "$d" && cat > a.cpp && g++ -std=c++17 -g -O1 -fsanitize=address,undefined a.cpp -o a && ASAN_OPTIONS=detect_leaks=0 ./a; rm -rf "$d"' <<'CPP'
#include <cstdio>
int main() { puts("C++ OK"); }
CPP

# Export to Markdown, through the sandbox. Expect the word Hello.
curl -s -X POST http://127.0.0.1:3001/api/export-document -H 'Content-Type: application/json' \
  -d '{"format":"md","rootFile":"main.tex","files":[{"path":"main.tex","content":"\\documentclass{article}\\begin{document}Hello\\end{document}"}]}'

# pandas is in the image. Expect a version number.
docker exec pdf-saas-sandbox python3 -c 'import pandas; print(pandas.__version__)'

# Citations and paper suggestions, which need the internet. Expect a BibTeX record, then a list of papers.
curl -s 'http://127.0.0.1:3001/api/citation-lookup?doi=10.1038/nature14539'
curl -s 'http://127.0.0.1:3001/api/reference-suggestions?q=deep+learning+image+recognition'

# No errors about the database or the sandbox.
docker compose logs --since 15m studio sandbox | grep -iE 'error|fail' | tail -20
```

If only the citation and suggestion checks fail, the server probably blocks `api.crossref.org` or `data.crosscite.org`.
Ask the person to allow them. There is no need to go back.

Then ask the person to sign in and look at these:

- The home page shows the courses with photos, and **Your projects** appears within a few seconds.
- An existing course opens with its students, its marks are as they were, and CA has not changed.
- In the editor, a project with its own font file makes a PDF, and a C++ program runs in the terminal.
- **Contests** opens as a page from the top menu.
- As an admin, `/dashboard` opens on Overview, and its System card shows the database and the code runner working.
- On the dashboard's People page, **Email your most frequent users** opens.

## 6. Tell the person

From this update:

- Visitor and page counts on the dashboard rise, because students who share a campus network are now counted one by one.
- Pictures that projects lost before this update do not come back. They have to be added again.
- C++ programs run slower with the memory checks. They can be turned off in the editor's View menu.
- Some dashboard totals may drop, because visits to the old PDF tools are no longer counted. No records are deleted.
- The deploy sends no emails to frequent users. The person sends them from the People page: first **Send this one to me**,
  then the rest once the test arrives. `spanway.si` must be verified in Resend. Do not send any yourself.

If the first update was not in yet (step 1 printed 0), also:

- Tests and practicals that were "out of 10" are now "out of 100". No CA changes. Lecturers should set the right "Out of".
- Emails to students stay off until a lecturer opens the early warnings on a course page and presses **Turn on**. Do not
  turn them on yourself.
- Existing courses stay always open until a lecturer gives them dates.
- Dates that lock mark entry are still for the whole site, so they also apply to a new cycle of a course.

## Going back

Go back only if the site is broken and a quick fix is not possible, and ask the person first. Look at what step 1 saved:

```bash
cat "$HOME/studio-first-update-was-in.txt"
```

### If it says 1

The version you go back to works with the changed database, so leave the database alone. Nothing people saved is lost.
Go straight to "Put the old version back".

### If it says 0

The older version cannot use the changed database, so the database must go back too. **Everything saved since the backup
is lost.** Make sure the person knows this.

```bash
cd /var/www/studio
docker compose stop studio sandbox

# Keep what is there now, in case something in it is needed. Go on only if you see "kept".
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-after-update-2.dump" && echo "kept"
```

```bash
# Make the database again from empty: pg_restore --clean fails here, because of the new tables.
docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < "$HOME/studio-before-update-2.dump" && echo "restore OK"
```

Go on only if you see `restore OK`.

### Put the old version back

```bash
cd /var/www/studio
git reset --hard "$(cat "$HOME/studio-before-update-2.commit")"
docker tag studio-rollback:before-update-2 "$(docker inspect -f '{{.Config.Image}}' pdf-saas-studio)"
docker compose up -d --no-build
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'   # expect 404
```

The files in `data/assets` can stay as they are. Do not run `./deploy.sh` again until the fault is fixed, because it
would deploy `main` again.
