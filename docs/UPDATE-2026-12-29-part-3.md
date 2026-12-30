# Third update of 29 December 2026: instructions for the Pi agent

> **Replaced by `docs/UPDATE-2026-12-30.md`. Do not run this file.** `main` now holds pull requests 32 and 33 too, and 33
> changes the database. If you have already run this file, that is fine: the new one covers both cases.

Deploy the current `main` to the server. This file covers pull requests 23 to 30. It continues from the second update
(`docs/UPDATE-2026-12-29-part-2.md`, pull requests 2 to 19), which should already be running. Step 1 checks that.

You already know the local repository, the remote and how you reach the server. Follow the steps in order.
**Stop and tell the person** if a step fails or a check gives a different answer. Never print the contents of `.env`.

## What is in this update

| Pull request | What it brings |
| --- | --- |
| 23, 29 | Going back from a project lands on that project's card, also with the phone's own back button |
| 24 | Phone layout: a folding menu, and the bird's path in two rows |
| 25 | Reference suggestions in the editor stand out in marigold |
| 26 | The editor has one bar. Some buttons moved into its menus |
| 27 | Learn's milestones teach first, then get harder, with bonus challenges |
| 28 | The student's score for the week replaces the rain paper on the bird's path |
| 30 | "Update as I type" in LaTeX is much faster. Changes the code of **both** `studio` and `sandbox` |

There is no database change, no new setting in `.env` and no new system package. The backup still comes first.

## 1. Check the starting point

Read this file in the local repository. Do not pull on the server yet: these commands record what is running now.

On the server:

```bash
cd /var/www/studio
git status --short            # look for local edits: a git deploy throws them away
git rev-parse HEAD | tee "$HOME/studio-before-update-3.commit"
grep '^DEPLOY_' .env | grep -v SSH   # git or registry, and which ref
docker compose ps             # db, studio and sandbox should be running
df -h . "$HOME" "$(docker info -f '{{.DockerRootDir}}')"   # the old and new images are kept side by side

# Is the second update running? Expect 1.
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM information_schema.tables WHERE table_name = 'wiserfiles_admin_emails';
SQL
```

- If the last command prints 0, stop and tell the person: the second update is not fully in, and this file is not enough.
- In `git` mode, `DEPLOY_GIT_REF` must be `main` or not set. If it is pinned to an old commit, `deploy.sh` deploys that
  commit again.
- If the disk cannot hold a second image of the current size plus a few GB, stop and tell the person.

## 2. Back up the database first

Make a new backup, even though there is one from the last update. Do not go on without a good one.

```bash
cd /var/www/studio
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-before-update-3.dump" && echo "backup OK"
ls -lh "$HOME/studio-before-update-3.dump"
docker compose exec -T db pg_restore --list < "$HOME/studio-before-update-3.dump" | grep -c 'TABLE DATA'
```

Go on only if you see `backup OK`, the file is not empty, and the last command prints a number above 0.

Back up the uploaded files too:

```bash
docker run --rm -v /var/www/studio/data/assets:/assets:ro alpine tar -cz -C /assets . > "$HOME/studio-before-update-3-assets.tgz" && echo "files OK"
```

Copy both backups off the server. They hold students' details, so keep them private and out of the repository.

## 3. Keep the running image

`deploy.sh` deletes untagged images when it finishes, so the old one needs a name:

```bash
docker tag "$(docker inspect -f '{{.Image}}' pdf-saas-studio)" studio-rollback:before-update-3
docker image inspect -f '{{.Id}}' studio-rollback:before-update-3
```

## 4. Deploy

In the local repository, check what will be deployed:

```bash
git fetch origin main
git merge-base --is-ancestor 764c689 origin/main && echo "all merged"
git log --first-parent --oneline 764c689..origin/main   # expect nothing, or only changes to this file
```

If the last command lists other pull requests, this file does not cover them. Ask the person before you go on.

Then use the way you normally deploy:

- **Build on the server** (`DEPLOY_MODE=git`): run `./deploy.sh` in `/var/www/studio`.
- **Build locally and push** (`DEPLOY_MODE=registry`): pull `main` in the local repository, then run
  `./ship.sh --publish --tag "$(git rev-parse --short HEAD)"` there. Do not use `--commit`.

The old version keeps running during the build. If the build fails, nothing has changed on the site.

## 5. Check it

On the server:

```bash
cd /var/www/studio

# Both containers run the same, new image. The two lines must match each other
# and differ from the image kept in step 3.
docker inspect -f '{{.Name}} {{.Image}}' pdf-saas-studio pdf-saas-sandbox

# The app answers. Expect 200. This does not touch the database.
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health

# The app reaches the database. Expect 404 (no such code). 500 means it cannot.
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'

# The new pages are in the image. Expect 1 or more, twice.
docker exec pdf-saas-studio grep -rl 'Making a program speak' /app/apps/studio/.next/static | wc -l
docker exec pdf-saas-studio grep -rl 'You were just here' /app/apps/studio/.next/static | wc -l

# The faster LaTeX updates are in the sandbox. Expect 1 or more, then a path ending in mylatexformat.ltx.
# If only the path is missing, updates still work but are slower: tell the person, and do not go back.
docker exec pdf-saas-sandbox grep -c quickPass /app/scripts/sandbox-runner.mjs
docker exec pdf-saas-sandbox kpsewhich mylatexformat.ltx

# A paper compiles through the sandbox. Expect an "x-latex-engine" line, then %PDF.
curl -s -D - -o /tmp/studio-check.pdf -X POST http://127.0.0.1:3001/api/latex-compile -H 'Content-Type: application/json' \
  -d '{"rootFile":"main.tex","files":[{"path":"main.tex","content":"\\documentclass{article}\\begin{document}Hello\\end{document}"}]}' | grep -i '^x-latex'
head -c 4 /tmp/studio-check.pdf; echo; rm -f /tmp/studio-check.pdf

# No errors about the database or the sandbox.
docker compose logs --since 15m studio sandbox | grep -iE 'error|fail' | tail -20
```

Then ask the person to sign in, reload any page that was already open, and look at these:

- **Learn**, then **Hello, World**, starts with a page called "Making a program speak". Solve one challenge: the XP goes
  up, and it shows in the score for the week on the home page.
- On a phone, open a project from the home page and press the phone's own back button. It lands on that project's card,
  marked "You were just here". The **Projects** arrow in the editor lands in the same place. This has not been tried on
  a real phone or in Safari, so try both an iPhone and an Android phone if you can.
- On a phone, the menu button opens and closes, and nothing runs off the side of the screen.
- In the editor, **File** holds Save, Rename, Download ZIP and Clean build.
- In a LaTeX project, turn on **Update as I type** and type a sentence. The page changes within a few seconds and does not
  go blank. Then press **Compile**: the PDF is complete, with its contents and references right.

## 6. Tell the person

- Students who have Learn open during the deploy must reload the page.
- Students keep all their XP and finished lessons. A lesson that was only partly done shows a different count, and
  unfinished code from the old exercises is no longer shown.
- The score for the week starts fresh every Monday.
- In the editor, light or dark and text size are now under **View**, and feedback and shortcuts under **Help**.

## Going back

Go back only if the site is broken and a quick fix is not possible, and ask the person first. The version from before
this update works with the same database, so **leave the database alone**. Nothing people saved is lost.

```bash
cd /var/www/studio
git reset --hard "$(cat "$HOME/studio-before-update-3.commit")"
docker tag studio-rollback:before-update-3 "$(docker inspect -f '{{.Config.Image}}' pdf-saas-studio)"
docker compose up -d --no-build
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3001/api/join?code=UPDATECHECK'   # expect 404
```

Challenges solved in the new Learn lessons keep their XP, but the old version may not show them as solved.

The database backup is only for damaged data. If it is ever needed, ask the person, then use the restore commands in
`docs/UPDATE-2026-12-29-part-2.md` with `studio-before-update-3.dump`. Everything saved since the backup would be lost.

Do not run `./deploy.sh` again until the fault is fixed, because it would deploy `main` again.
