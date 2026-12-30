# Studio

The Research Studio app (LaTeX/Python/C++ editor, courses, groups, dashboard).
Formerly `apps/studio` of the `pdf-saas` monorepo; now its own repository.

```
studio/
├── apps/
│   └── studio/      # Research Studio (Next.js 16 App Router)
├── packages/
│   ├── shared/      # @wiserfiles/shared — utils, pdf transforms
│   └── ui/          # @wiserfiles/ui — shadcn/ui (Base UI) primitives + chrome
├── scripts/         # sandbox-runner + marks-sheet export helpers
├── vendor/doctest/  # doctest.h for C++ unit-test grading
├── tests/           # Playwright editor/upload tests
└── Dockerfile       # single-app image (pnpm, no APP build arg)
```

pnpm workspaces (`apps/*`, `packages/*`). The app imports the shared packages by
name (`@wiserfiles/shared`, `@wiserfiles/ui`) through `transpilePackages`.

## Run locally

```bash
pnpm install
pnpm dev        # http://localhost:3000 (rewrites / -> /research-studio)
```

The app needs a Postgres database (`DATABASE_URL`) for its db-backed features;
the `db-migrations` test suite auto-skips when `DATABASE_URL` is unset.

## Quality checks

```bash
pnpm lint        # backend surface (app/api + lib, packages/src)
pnpm test        # vitest across workspaces (db tests skip without DATABASE_URL)
pnpm typecheck   # tsc --noEmit per workspace
pnpm build       # production Next.js build
```

## Docker / deploy

> **Before you deploy course cycles (pull request 5) or mark entry (pull
> request 6): back up the database.** The new version changes the database by
> itself when it starts, and the version from before course cycles will not
> start on the changed database. One backup covers both if you deploy them
> together. On the server, before
> `./deploy.sh` or `./ship.sh`:
>
> ```bash
> cd /var/www/studio
> docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$HOME/studio-before-deploy.dump"
> ls -lh "$HOME/studio-before-deploy.dump"   # must not be empty
> ```
>
> Do not deploy if this fails. To go back to the older version, restore this
> file first.

> **Editor fixes (pull request 7): rebuild and restart both `studio` and
> `sandbox`.** They share one image, and the exports, saved files and terminal
> fail if only one is updated. Afterwards, in a LaTeX project, try Export to
> Word and add one citation from a DOI. The server must be able to reach
> `api.crossref.org` and `data.crosscite.org`.
>
> **Reference suggestions** need nothing extra. If searches are slow with many
> people writing, set `CROSSREF_MAILTO` in `.env` to a contact address. It is
> sent to Crossref and gives Studio their faster queue.

> **Live results, C++ memory checks and imported fonts: rebuild the image and
> restart both `studio` and `sandbox`.** The image now also installs XeLaTeX and
> LuaLaTeX, so the build takes longer and needs more disk space. There is no
> database change. Afterwards, compile a paper that uses
> `\usepackage{fontspec}`, and run a C++ program.

> **Email reminders and calendar links.** The database gets two new tables and two
> new columns by itself. Email uses the same `RESEND_API_KEY` as before. No course
> sends anything until its lecturer turns reminders on or ticks the box on a
> notice. Resend's free plan stops at 100 emails a day for the whole site, so a
> large class needs a paid plan; the emails left over go out when the limit resets,
> unless the deadline has passed.

Single-image build:

```bash
docker build \
  --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=your_publishable_key \
  -t ghcr.io/your-org/wiserfiles-studio:main .
```

Or via compose:

```bash
cp env.compose.example .env
docker compose up -d --build
```

The stack runs four services: `db` (Postgres), `studio` (port 3001),
`sandbox` (isolated runner for all student code, figures and LaTeX, reusing the studio image), and
`backup` (a tested copy of the database and uploaded files every night).
Backups, restoring and the alert for when the site is down are in [`docs/BACKUPS.md`](docs/BACKUPS.md).
Set `SANDBOX_TOKEN` in `.env` first; see `docs/UPGRADE-learn-security.md`.

Deploy on the VPS with `./deploy.sh` (`DEPLOY_MODE=git` default; `registry`
pulls a prebuilt `STUDIO_IMAGE`). See `env.compose.example` for all variables
and `release.sh` / `ship.sh` for local build/push helpers.
