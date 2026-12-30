// Single shared PostgreSQL pool + one-time schema migration.
//
// Previously each route constructed `new Pool({ max: 1 })` per request, ran
// CREATE TABLE IF NOT EXISTS, and called pool.end() — a fresh TCP connection
// and a DDL round-trip on every request, with several error paths leaking the
// pool. One shared pool and a lazy, idempotent migration removes all of that.

import { Pool, type PoolClient } from "pg";
import { execSync } from "node:child_process";

// NOTE: do not throw at import time. `next build` imports every route that
// imports this module, and the builder stage has no DATABASE_URL — a top-level
// throw breaks the build. Fail loudly in ensureMigrated() instead.

// Resolve the DB hostname to an IP once and connect by IP. Docker's embedded
// DNS can intermittently stall for long-lived Node processes, which surfaced
// as "timeout exceeded when trying to connect" and a 15s+ delay on every
// request. Connecting by IP removes that per-connection lookup entirely.
function resolveDbHost(url: string): string {
  if (!url) return url;
  try {
    const u = new URL(url);
    const host = u.hostname;
    if (host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return url;
    const out = execSync(`getent hosts ${host}`, { encoding: "utf8", timeout: 3000 });
    const ip = out.trim().split(/\s+/)[0];
    if (ip) {
      u.hostname = ip;
      return u.toString();
    }
  } catch {
    // fall through to the original hostname
  }
  return url;
}

let connectionString = resolveDbHost(process.env.DATABASE_URL || "");
/** For the one listening connection that lives outside the pool. */
export const currentConnectionString = () => connectionString;

let pool = createDbPool();

function createDbPool(): Pool {
  // Re-resolve on every pool creation so a DB container IP change heals itself.
  connectionString = resolveDbHost(process.env.DATABASE_URL || "");
  const p = new Pool({
    connectionString: connectionString || "postgresql://localhost:5432/__missing__",
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
    // TCP keepalive so long-lived idle connections are detected as dead.
    keepAlive: true,
  });
  // If the pool's connections die (e.g. a Docker network blip after a deploy),
  // replace it so the next query gets a fresh pool instead of an ever-failing
  // one. pg removes the broken client itself, but a recreated pool also clears
  // any stale socket/DNS state.
  p.on("error", (error) => {
    console.error("[db] pool error:", error instanceof Error ? error.message : String(error));
    pool = createDbPool();
  });
  return p;
}

// A thin query wrapper that retries transient connect timeouts (Docker DNS /
// network can be briefly unsettled right after a deploy), so one bad
// connection doesn't fail the request.
export const db = {
  async query(sql: string, params?: unknown[]) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await pool.query(sql, params);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (!msg.includes("timeout exceeded when trying to connect")) throw error;
        // Recreate the pool so a stale connection/DNS state (e.g. a DB
        // container IP change after a deploy) heals on the next attempt
        // instead of retrying the same dead pool.
        pool = createDbPool();
        if (attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
      }
    }
  },
  connect() {
    return pool.connect();
  },
};

/** Runs `work` as one step: everything is saved, or nothing is. */
export async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => { /* the connection is gone */ });
    throw error;
  } finally {
    client.release();
  }
}

// Backfill assistant group-staff assignments: every user enrolled with
// role = 'assistant' in a course cohort is assigned to every practical group
// in that course, so pre-Phase-3 assistants (who predate the group_staff
// table) can still assess. Idempotent + duplicate-safe. Also run at seed time
// (see ensureGroupsSeeded) so fresh databases get the same backfill once the
// groups are created.
export const ASSISTANT_GROUP_STAFF_BACKFILL = `
  INSERT INTO wiserfiles_group_staff (group_id, user_id, role)
  SELECT g.id, e.user_id, 'assistant'
  FROM wiserfiles_enrollments e
  JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
  JOIN wiserfiles_groups g ON g.course_id = c.course_id
  WHERE e.role = 'assistant' AND e.status = 'active'
  ON CONFLICT (group_id, user_id) DO NOTHING`;

/** For queries that join an enrollment `e` to its course `co`: staff can prepare
 *  a course before it opens, and students see it from its first day. */
export const VISIBLE_TO_MEMBER = `(e.role <> 'student' OR co.opens_at IS NULL OR co.opens_at <= NOW())`;

export const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS wiserfiles_research_projects (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    entries JSONB NOT NULL,
    selected_path TEXT NOT NULL,
    last_compile_at TEXT NOT NULL DEFAULT 'Not compiled yet',
    revisions JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, id)
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_research_projects_user_updated_idx
   ON wiserfiles_research_projects (user_id, updated_at DESC)`,
  `ALTER TABLE wiserfiles_research_projects
   ADD COLUMN IF NOT EXISTS revisions JSONB NOT NULL DEFAULT '[]'::jsonb`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_collab_docs (
    project_id TEXT NOT NULL,
    file_path TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, file_path)
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_collab_presence (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#4ade80',
    cursor_pos INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, project_id)
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_shared_projects (
    id TEXT PRIMARY KEY,
    data JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_user_secrets (
    user_id TEXT PRIMARY KEY,
    github_token TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE wiserfiles_user_secrets ADD COLUMN IF NOT EXISTS github_installation_id TEXT`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_analytics (
    id SERIAL PRIMARY KEY,
    event TEXT NOT NULL,
    path TEXT,
    referrer TEXT,
    tool TEXT,
    user_agent TEXT,
    ip_hash TEXT,
    country TEXT,
    city TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE wiserfiles_analytics ADD COLUMN IF NOT EXISTS country TEXT`,
  `ALTER TABLE wiserfiles_analytics ADD COLUMN IF NOT EXISTS city TEXT`,
  `ALTER TABLE wiserfiles_analytics ADD COLUMN IF NOT EXISTS user_id TEXT`,
  `ALTER TABLE wiserfiles_analytics ADD COLUMN IF NOT EXISTS detail TEXT`,
  `ALTER TABLE wiserfiles_analytics ADD COLUMN IF NOT EXISTS duration_ms INTEGER`,
  // The dashboard asks for recent activity every few seconds.
  `CREATE INDEX IF NOT EXISTS wiserfiles_analytics_created_idx ON wiserfiles_analytics (created_at)`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_feedback (
    id SERIAL PRIMARY KEY,
    user_id TEXT,
    email TEXT,
    kind TEXT NOT NULL DEFAULT 'general',
    rating INTEGER,
    reason TEXT,
    message TEXT,
    path TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_user_roles (
    user_id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_ai_usage (
    user_key TEXT PRIMARY KEY,
    usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
    count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_project_invites (
    id SERIAL PRIMARY KEY,
    project_id TEXT NOT NULL,
    project_name TEXT NOT NULL DEFAULT '',
    invited_by TEXT NOT NULL,
    shared_with_email TEXT NOT NULL,
    access_level TEXT NOT NULL DEFAULT 'read',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_seasons (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_cohorts (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    join_code TEXT UNIQUE NOT NULL,
    season_id INTEGER REFERENCES wiserfiles_seasons(id) ON DELETE SET NULL,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_challenges (
    id SERIAL PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    language TEXT NOT NULL,
    difficulty TEXT NOT NULL DEFAULT 'easy',
    statement_md TEXT NOT NULL,
    starter_code TEXT NOT NULL DEFAULT '',
    hidden_tests JSONB NOT NULL DEFAULT '[]'::jsonb,
    time_limit_ms INTEGER NOT NULL DEFAULT 15000,
    points INTEGER NOT NULL DEFAULT 10,
    season_id INTEGER REFERENCES wiserfiles_seasons(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE wiserfiles_challenges ADD COLUMN IF NOT EXISTS test_mode TEXT NOT NULL DEFAULT 'io'`,
  `ALTER TABLE wiserfiles_challenges ADD COLUMN IF NOT EXISTS sample_input TEXT NOT NULL DEFAULT ''`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_submissions (
    id SERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    challenge_id INTEGER NOT NULL REFERENCES wiserfiles_challenges(id) ON DELETE CASCADE,
    cohort_id INTEGER REFERENCES wiserfiles_cohorts(id) ON DELETE SET NULL,
    season_id INTEGER REFERENCES wiserfiles_seasons(id) ON DELETE SET NULL,
    language TEXT NOT NULL,
    passed BOOLEAN NOT NULL DEFAULT FALSE,
    tests_passed INTEGER NOT NULL DEFAULT 0,
    tests_total INTEGER NOT NULL DEFAULT 0,
    exit_code INTEGER,
    output TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_challenge_solves (
    user_id TEXT NOT NULL,
    challenge_id INTEGER NOT NULL REFERENCES wiserfiles_challenges(id) ON DELETE CASCADE,
    cohort_id INTEGER NOT NULL REFERENCES wiserfiles_cohorts(id) ON DELETE CASCADE,
    season_id INTEGER REFERENCES wiserfiles_seasons(id) ON DELETE SET NULL,
    points INTEGER NOT NULL DEFAULT 0,
    solved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, challenge_id, cohort_id)
  )`,

  `CREATE TABLE IF NOT EXISTS wiserfiles_leaderboard_opt_in (
    user_id TEXT NOT NULL,
    cohort_id INTEGER NOT NULL REFERENCES wiserfiles_cohorts(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    opted_in BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (user_id, cohort_id)
  )`,

  // ── Courses + enrollment split ───────────────────────────────────
  // A course is a subject (persists across years); a cohort is course ×
  // season × section; enrollment is the membership record (role + status +
  // student_id). Leaderboard consent is a separate, shrinkable record.
  `CREATE TABLE IF NOT EXISTS wiserfiles_courses (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    institution TEXT NOT NULL DEFAULT '',
    owner_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (code, institution)
  )`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS course_id INTEGER REFERENCES wiserfiles_courses(id) ON DELETE SET NULL`,
  // Research projects may be tagged to the course they belong to (nullable for
  // existing projects). A course therefore reads like a project folder.
  `ALTER TABLE wiserfiles_research_projects ADD COLUMN IF NOT EXISTS course_id INTEGER REFERENCES wiserfiles_courses(id) ON DELETE SET NULL`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS join_code_expires_at TIMESTAMPTZ`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS join_code_max_uses INTEGER`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS join_code_uses INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_enrollments (
    user_id TEXT NOT NULL,
    cohort_id INTEGER NOT NULL REFERENCES wiserfiles_cohorts(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'student',
    status TEXT NOT NULL DEFAULT 'active',
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    student_id TEXT,
    PRIMARY KEY (user_id, cohort_id)
  )`,

  // ── Roster (institutional student IDs) ──────────────────────────
  `CREATE TABLE IF NOT EXISTS wiserfiles_roster (
    cohort_id INTEGER NOT NULL REFERENCES wiserfiles_cohorts(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL,
    claimed_by TEXT,
    claimed_at TIMESTAMPTZ,
    PRIMARY KEY (cohort_id, student_id)
  )`,

  // ── Problem sets (assignments with due dates, owned by a course) ──
  `CREATE TABLE IF NOT EXISTS wiserfiles_problem_sets (
    id SERIAL PRIMARY KEY,
    course_id INTEGER NOT NULL REFERENCES wiserfiles_courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    due_at TIMESTAMPTZ,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_problem_set_challenges (
    problem_set_id INTEGER NOT NULL REFERENCES wiserfiles_problem_sets(id) ON DELETE CASCADE,
    challenge_id INTEGER NOT NULL REFERENCES wiserfiles_challenges(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (problem_set_id, challenge_id)
  )`,

  // ── Practice mode + integrity ─────────────────────────────────────
  `ALTER TABLE wiserfiles_submissions ADD COLUMN IF NOT EXISTS practice BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE wiserfiles_submissions ADD COLUMN IF NOT EXISTS source_hash TEXT`,

  // ── Contests ───────────────────────────────────────────────────
  // A cohort doubles as a contest: anyone can host one, with a time window,
  // scoring mode, prize tiers, an optional public page, and an assigned set of
  // challenges.
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS slug TEXT`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS scoring_mode TEXT NOT NULL DEFAULT 'solve'`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS prizes JSONB`,
  `CREATE UNIQUE INDEX IF NOT EXISTS wiserfiles_cohorts_slug_key ON wiserfiles_cohorts (slug) WHERE slug IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_contest_challenges (
    contest_id INTEGER NOT NULL REFERENCES wiserfiles_cohorts(id) ON DELETE CASCADE,
    challenge_id INTEGER NOT NULL REFERENCES wiserfiles_challenges(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (contest_id, challenge_id)
  )`,

  // ── ICPC scoring + leaderboard freeze ───────────────────────────
  `ALTER TABLE wiserfiles_challenge_solves ADD COLUMN IF NOT EXISTS wrong_attempts INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE wiserfiles_challenge_solves ADD COLUMN IF NOT EXISTS penalty_minutes INTEGER`,
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS freeze_at TIMESTAMPTZ`,
  `ALTER TABLE wiserfiles_enrollments ADD COLUMN IF NOT EXISTS is_disqualified BOOLEAN NOT NULL DEFAULT FALSE`,

  // ── Hints that cost points ─────────────────────────────────────
  `ALTER TABLE wiserfiles_challenges ADD COLUMN IF NOT EXISTS hints JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE wiserfiles_challenges ADD COLUMN IF NOT EXISTS hint_cost INTEGER NOT NULL DEFAULT 5`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_hint_reveals (
    user_id TEXT NOT NULL,
    challenge_id INTEGER NOT NULL REFERENCES wiserfiles_challenges(id) ON DELETE CASCADE,
    cohort_id INTEGER NOT NULL REFERENCES wiserfiles_cohorts(id) ON DELETE CASCADE,
    hint_index INTEGER NOT NULL DEFAULT 0,
    cost INTEGER NOT NULL DEFAULT 0,
    revealed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, challenge_id, cohort_id, hint_index)
  )`,

  // ── Teams ──────────────────────────────────────────────────────
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS team_mode BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_teams (
    id SERIAL PRIMARY KEY,
    contest_id INTEGER NOT NULL REFERENCES wiserfiles_cohorts(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    captain_user_id TEXT NOT NULL,
    join_code TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (contest_id, name)
  )`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_team_members (
    team_id INTEGER NOT NULL REFERENCES wiserfiles_teams(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (team_id, user_id)
  )`,
  `ALTER TABLE wiserfiles_challenge_solves ADD COLUMN IF NOT EXISTS team_id INTEGER`,
  `ALTER TABLE wiserfiles_submissions ADD COLUMN IF NOT EXISTS team_id INTEGER`,

  // ── Practical groups (students add themselves) ─────────
  `CREATE TABLE IF NOT EXISTS wiserfiles_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    schedule TEXT NOT NULL DEFAULT '',
    capacity INTEGER NOT NULL DEFAULT 50,
    session_count INTEGER NOT NULL DEFAULT 4,
    test_count INTEGER NOT NULL DEFAULT 1,
    exam_count INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE wiserfiles_groups ADD COLUMN IF NOT EXISTS session_count INTEGER NOT NULL DEFAULT 4`,
  `ALTER TABLE wiserfiles_groups ADD COLUMN IF NOT EXISTS test_count INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE wiserfiles_groups ADD COLUMN IF NOT EXISTS exam_count INTEGER NOT NULL DEFAULT 1`,
  // Bump the default test count 1 → 3 for groups that already exist (new
  // groups are seeded with DEFAULT_TEST_COUNT = 3). The WHERE scope makes the
  // re-run a no-op and leaves teacher-customised counts untouched.
  `UPDATE wiserfiles_groups SET test_count = 3 WHERE test_count = 1`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_group_members (
    user_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    surname TEXT NOT NULL DEFAULT '',
    programme TEXT NOT NULL DEFAULT '',
    student_id TEXT NOT NULL DEFAULT '',
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, group_id)
  )`,
  `ALTER TABLE wiserfiles_group_members ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_group_members ADD COLUMN IF NOT EXISTS surname TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_group_members ADD COLUMN IF NOT EXISTS programme TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_group_members ADD COLUMN IF NOT EXISTS student_id TEXT NOT NULL DEFAULT ''`,

  // ── Practical-group assessment (assistant-marked sessions + tests) ────
  `CREATE TABLE IF NOT EXISTS wiserfiles_group_sessions (
    id SERIAL PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES wiserfiles_groups(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    max_marks INTEGER NOT NULL DEFAULT 10,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE wiserfiles_group_sessions ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'practical'`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_assessment_marks (
    session_id INTEGER NOT NULL REFERENCES wiserfiles_group_sessions(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL,
    score NUMERIC,
    PRIMARY KEY (session_id, student_id)
  )`,
  // What each test or practical is marked out of. Every row used to say 10,
  // with no way to change it, while CA treated the marks as percentages. So a
  // row nobody has set counts as out of 100, which keeps every CA as it was.
  `ALTER TABLE wiserfiles_group_sessions ADD COLUMN IF NOT EXISTS max_set BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE wiserfiles_group_sessions ALTER COLUMN max_marks SET DEFAULT 100`,
  `UPDATE wiserfiles_group_sessions SET max_marks = 100 WHERE max_marks = 10 AND NOT max_set`,
  // The student did not write it. It counts as zero, but it is not a missing mark.
  `ALTER TABLE wiserfiles_assessment_marks ADD COLUMN IF NOT EXISTS absent BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_assessment_tests (
    group_id TEXT NOT NULL REFERENCES wiserfiles_groups(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL,
    score NUMERIC,
    PRIMARY KEY (group_id, student_id)
  )`,

  // ── Practical-group switches (student moved between groups) ──
  `CREATE TABLE IF NOT EXISTS wiserfiles_group_switch_log (
    id SERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    student_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    surname TEXT NOT NULL DEFAULT '',
    from_group_id TEXT NOT NULL,
    to_group_id TEXT NOT NULL,
    switched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_group_switch_log_at_idx
   ON wiserfiles_group_switch_log (switched_at DESC)`,

  // ── Courses: revocable join links ──────────────────────────────
  // join_code becomes nullable so a course/contest can revoke its link while
  // keeping existing enrollments (and their submissions) intact.
  `ALTER TABLE wiserfiles_cohorts ALTER COLUMN join_code DROP NOT NULL`,

  // Default lecturer email domains for teacher gating (admin-settable later).
  `INSERT INTO wiserfiles_settings (key, value) VALUES ('lecturer_email_domains', 'uneswa.ac.sz')
   ON CONFLICT (key) DO NOTHING`,

  // ── The bin ─────────────────────────────────────────────────────
  // A deleted course or project leaves its tables at once, and its rows wait
  // here for 30 days in case it is wanted back (lib/bin.ts).
  `CREATE TABLE IF NOT EXISTS wiserfiles_bin (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    name TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    deleted_by TEXT NOT NULL,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_bin_owner_idx ON wiserfiles_bin (owner_id, deleted_at DESC)`,
  // relink: not a deleted row, but one that pointed at a deleted row.
  `CREATE TABLE IF NOT EXISTS wiserfiles_bin_rows (
    bin_id TEXT NOT NULL REFERENCES wiserfiles_bin(id) ON DELETE CASCADE,
    seq BIGSERIAL,
    table_name TEXT NOT NULL,
    relink BOOLEAN NOT NULL DEFAULT FALSE,
    row JSONB NOT NULL,
    PRIMARY KEY (bin_id, seq)
  )`,

  // ── CSC111 one-time seed ────────────────────────────────────────
  // Creates the course + its cohort (membership container) and enrols every
  // current practical-group member plus assistants. Idempotent and
  // duplicate-safe: re-runs on each deploy and inserts any missing members
  // without overwriting existing enrollments or inventing Clerk user ids.
  `INSERT INTO wiserfiles_courses (code, title, institution, owner_id)
   SELECT 'CSC111', 'Introduction to Computer Science', 'UNESWA', 'system'
   WHERE NOT EXISTS (SELECT 1 FROM wiserfiles_courses WHERE code = 'CSC111' AND institution = 'UNESWA')
     AND NOT EXISTS (SELECT 1 FROM wiserfiles_bin WHERE kind = 'course' AND detail->>'code' = 'CSC111')`,

  `INSERT INTO wiserfiles_cohorts (name, join_code, slug, course_id, created_by)
   SELECT 'CSC111', NULL, 'csc111', c.id, 'system'
   FROM wiserfiles_courses c
   WHERE c.code = 'CSC111' AND c.institution = 'UNESWA'
     AND NOT EXISTS (SELECT 1 FROM wiserfiles_cohorts WHERE slug = 'csc111')
   ORDER BY c.id LIMIT 1`,

  // A group belongs to one course. Added before the seed below, which needs to
  // tell this course's groups from every other course's. Null only for groups
  // from before courses existed; those are backfilled further down.
  `ALTER TABLE wiserfiles_groups ADD COLUMN IF NOT EXISTS course_id INTEGER REFERENCES wiserfiles_courses(id) ON DELETE CASCADE`,

  // Map each group member's student number to their Clerk user id via the
  // existing enrollment roster first, else fall back to the group member's own
  // user id. Never invent an id.
  `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status, student_id)
   SELECT COALESCE(
            (SELECT e.user_id FROM wiserfiles_enrollments e
             WHERE e.student_id = gm.student_id AND e.student_id <> '' AND e.user_id <> ''
             ORDER BY e.joined_at DESC LIMIT 1),
            gm.user_id
          ),
          ch.id, 'student', 'active', gm.student_id
   FROM wiserfiles_group_members gm
   JOIN wiserfiles_cohorts ch ON ch.slug = 'csc111'
   JOIN wiserfiles_groups g ON g.id = gm.group_id
   WHERE gm.user_id IS NOT NULL AND gm.user_id <> ''
     AND (g.course_id IS NULL OR g.course_id = ch.course_id)
   ON CONFLICT (user_id, cohort_id) DO NOTHING`,

  // Enrol assistants as assessors (they assess but do not create/manage).
  `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status)
   SELECT ur.user_id, ch.id, 'assistant', 'active'
   FROM wiserfiles_user_roles ur
   JOIN wiserfiles_cohorts ch ON ch.slug = 'csc111'
   WHERE ur.role = 'assistant'
   ON CONFLICT (user_id, cohort_id) DO NOTHING`,

  // Record group members whose student number has no matching Clerk user id
  // so a later step can backfill them (do not invent user ids).
  `INSERT INTO wiserfiles_roster (cohort_id, student_id)
   SELECT ch.id, gm.student_id
   FROM wiserfiles_group_members gm
   JOIN wiserfiles_cohorts ch ON ch.slug = 'csc111'
   JOIN wiserfiles_groups g ON g.id = gm.group_id
   WHERE (gm.user_id IS NULL OR gm.user_id = '') AND gm.student_id <> ''
     AND (g.course_id IS NULL OR g.course_id = ch.course_id)
   ON CONFLICT (cohort_id, student_id) DO NOTHING`,

  // ── Phase 3: practical groups are sub-groupings within a course ──
  // Staff assignment: an assistant or lecturer is assigned to one or more
  // groups to teach/assess. Admin bypasses this (assesses everything).
  `CREATE TABLE IF NOT EXISTS wiserfiles_group_staff (
    group_id TEXT NOT NULL REFERENCES wiserfiles_groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'assistant',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, user_id)
  )`,

  // Backfill the existing (previously global) practical groups under CSC111,
  // resolved by code so the course id can differ between environments.
  `UPDATE wiserfiles_groups
   SET course_id = (SELECT id FROM wiserfiles_courses WHERE code = 'CSC111' AND institution = 'UNESWA' ORDER BY id LIMIT 1)
   WHERE course_id IS NULL`,

  // Enrol any assistant-enrolled-in-a-course-cohort into every group of that
  // course, so Phase-3 group-scoped assessment still works for assistants who
  // were seeded before wiserfiles_group_staff existed.
  ASSISTANT_GROUP_STAFF_BACKFILL,

  // ── Course materials: lecture notes, links, and videos ──────────
  // A teacher-authored material scoped to a course. `kind` is 'note' (markdown
  // body), 'link', or 'video' (URL body). Students may read; teachers may write.
  `CREATE TABLE IF NOT EXISTS wiserfiles_course_materials (
    id SERIAL PRIMARY KEY,
    course_id INTEGER NOT NULL REFERENCES wiserfiles_courses(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'note',
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_course_materials_course_created_idx
   ON wiserfiles_course_materials (course_id, created_at DESC)`,

  // ── Joining a course ────────────────────────────────────────────
  // join_policy 'open': anyone with the link. 'approve': the lecturer accepts
  // each request (enrollment status 'pending'). 'list': class list only.
  `ALTER TABLE wiserfiles_cohorts ADD COLUMN IF NOT EXISTS join_policy TEXT NOT NULL DEFAULT 'open'`,
  `ALTER TABLE wiserfiles_roster ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_roster_email_idx ON wiserfiles_roster (email) WHERE email <> '' AND claimed_by IS NULL`,

  // ── Project membership (who may collaborate on a project id) ─────
  `CREATE TABLE IF NOT EXISTS wiserfiles_project_members (
    project_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    access TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, user_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS wiserfiles_project_members_owner_key
   ON wiserfiles_project_members (project_id) WHERE access = 'owner'`,
  `ALTER TABLE wiserfiles_shared_projects ADD COLUMN IF NOT EXISTS granted_access TEXT`,
  // One-time backfill: whoever saved a project first owns it; people already
  // holding the same project are its existing collaborators. Guarded by a
  // settings row so a later copy of a project id never gains access on restart.
  `INSERT INTO wiserfiles_project_members (project_id, user_id, access)
   SELECT id, user_id, CASE WHEN rn = 1 THEN 'owner' ELSE 'write' END
   FROM (SELECT id, user_id, ROW_NUMBER() OVER (PARTITION BY id ORDER BY created_at, user_id) AS rn
         FROM wiserfiles_research_projects) p
   WHERE NOT EXISTS (SELECT 1 FROM wiserfiles_settings WHERE key = 'project_members_backfilled')
   ON CONFLICT DO NOTHING`,
  `INSERT INTO wiserfiles_settings (key, value) VALUES ('project_members_backfilled', '1') ON CONFLICT (key) DO NOTHING`,

  // ── Learn: progress saved to the account ────────────────────────
  `CREATE TABLE IF NOT EXISTS wiserfiles_learn_solves (
    user_id TEXT NOT NULL,
    exercise_key TEXT NOT NULL,
    xp INTEGER NOT NULL,
    imported BOOLEAN NOT NULL DEFAULT FALSE,
    solved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, exercise_key)
  )`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_learn_attempts (
    user_id TEXT NOT NULL,
    exercise_key TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    hints INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, exercise_key)
  )`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_learn_days (
    user_id TEXT NOT NULL,
    day DATE NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  )`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_learn_profiles (
    user_id TEXT PRIMARY KEY,
    streak INTEGER NOT NULL DEFAULT 0,
    last_active DATE,
    rest_days INTEGER NOT NULL DEFAULT 1,
    daily_goal INTEGER NOT NULL DEFAULT 30
  )`,

  // ── Assignments ─────────────────────────────────────────────────
  // A lecturer's own exercises live beside the library, tied to their course.
  // Every query that lists the public library must ask for course_id IS NULL.
  `ALTER TABLE wiserfiles_challenges ADD COLUMN IF NOT EXISTS course_id INTEGER REFERENCES wiserfiles_courses(id) ON DELETE CASCADE`,
  `ALTER TABLE wiserfiles_challenges ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_problem_sets ADD COLUMN IF NOT EXISTS opens_at TIMESTAMPTZ`,
  `ALTER TABLE wiserfiles_problem_sets ADD COLUMN IF NOT EXISTS allow_late BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE wiserfiles_problem_sets ADD COLUMN IF NOT EXISTS part_marks BOOLEAN NOT NULL DEFAULT TRUE`,
  // One row per student and exercise: their best result, and their last code.
  `CREATE TABLE IF NOT EXISTS wiserfiles_assignment_work (
    problem_set_id INTEGER NOT NULL REFERENCES wiserfiles_problem_sets(id) ON DELETE CASCADE,
    challenge_id INTEGER NOT NULL REFERENCES wiserfiles_challenges(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    best_passed INTEGER NOT NULL DEFAULT 0,
    tests_total INTEGER NOT NULL DEFAULT 0,
    best_code TEXT NOT NULL DEFAULT '',
    best_late BOOLEAN NOT NULL DEFAULT FALSE,
    code_hash TEXT,
    last_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (problem_set_id, challenge_id, user_id)
  )`,

  // Why a lecturer turned down a request to join (enrollment status 'declined').
  `ALTER TABLE wiserfiles_enrollments ADD COLUMN IF NOT EXISTS decline_reason TEXT NOT NULL DEFAULT ''`,

  // A closed group keeps its students, and lets nobody else in.
  `ALTER TABLE wiserfiles_groups ADD COLUMN IF NOT EXISTS is_open BOOLEAN NOT NULL DEFAULT TRUE`,

  // Practical groups: 'approve', the lecturer accepts each student, or 'open',
  // students go straight into any open group with space.
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS group_policy TEXT NOT NULL DEFAULT 'approve'`,
  // When the course's own photo was last changed. Empty: it uses the automatic one.
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS photo_at TIMESTAMPTZ`,
  // One request at a time for each student in a course. A student who wants to
  // move keeps their place in the old group until the lecturer accepts.
  `CREATE TABLE IF NOT EXISTS wiserfiles_group_requests (
    user_id TEXT NOT NULL,
    course_id INTEGER NOT NULL REFERENCES wiserfiles_courses(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES wiserfiles_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    surname TEXT NOT NULL DEFAULT '',
    programme TEXT NOT NULL DEFAULT '',
    student_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, course_id)
  )`,

  // ── Teaching a course ───────────────────────────────────────────
  // Notes and files belong to a topic ("Week 3"); a draft is for staff only.
  `ALTER TABLE wiserfiles_course_materials ADD COLUMN IF NOT EXISTS topic TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_course_materials ADD COLUMN IF NOT EXISTS is_draft BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE wiserfiles_course_materials ADD COLUMN IF NOT EXISTS file_name TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_course_materials ADD COLUMN IF NOT EXISTS file_size INTEGER NOT NULL DEFAULT 0`,
  // quiz_key is a fingerprint of the question and its answers, so changing
  // them starts a new count.
  `CREATE TABLE IF NOT EXISTS wiserfiles_quiz_answers (
    material_id INTEGER NOT NULL REFERENCES wiserfiles_course_materials(id) ON DELETE CASCADE,
    quiz_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    choice INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (material_id, quiz_key, user_id)
  )`,
  // Online classes, on any service that gives a link.
  `CREATE TABLE IF NOT EXISTS wiserfiles_course_sessions (
    id SERIAL PRIMARY KEY,
    course_id INTEGER NOT NULL REFERENCES wiserfiles_courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    link TEXT NOT NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    minutes INTEGER NOT NULL DEFAULT 60,
    weekly BOOLEAN NOT NULL DEFAULT FALSE,
    until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_course_sessions_course_idx ON wiserfiles_course_sessions (course_id)`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_course_notices (
    id SERIAL PRIMARY KEY,
    course_id INTEGER NOT NULL REFERENCES wiserfiles_courses(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_course_notices_course_idx ON wiserfiles_course_notices (course_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_course_questions (
    id SERIAL PRIMARY KEY,
    course_id INTEGER NOT NULL REFERENCES wiserfiles_courses(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    material_id INTEGER REFERENCES wiserfiles_course_materials(id) ON DELETE SET NULL,
    body TEXT NOT NULL,
    code TEXT NOT NULL DEFAULT '',
    answer TEXT NOT NULL DEFAULT '',
    answered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_course_questions_course_idx ON wiserfiles_course_questions (course_id, created_at DESC)`,

  // ── Helping each other, and stamps ──────────────────────────────
  // A classmate's answer. The person who asked, or staff, can mark it helpful.
  `CREATE TABLE IF NOT EXISTS wiserfiles_question_replies (
    id SERIAL PRIMARY KEY,
    question_id INTEGER NOT NULL REFERENCES wiserfiles_course_questions(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    body TEXT NOT NULL,
    helpful BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_question_replies_question_idx ON wiserfiles_question_replies (question_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_question_replies_user_idx ON wiserfiles_question_replies (user_id) WHERE helpful`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_group_cheers (
    group_id TEXT NOT NULL REFERENCES wiserfiles_groups(id) ON DELETE CASCADE,
    problem_set_id INTEGER NOT NULL REFERENCES wiserfiles_problem_sets(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, problem_set_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_stamps (
    user_id TEXT NOT NULL,
    stamp TEXT NOT NULL,
    earned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, stamp)
  )`,

  // ── When a course runs ──────────────────────────────────────────
  // No dates: always open. A new cycle is a new course row that points at the
  // last one, so earlier students, work and marks are never touched. The same
  // code may be used once for each period, the name of a cycle.
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS period TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS opens_at TIMESTAMPTZ`,
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS closes_at TIMESTAMPTZ`,
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS previous_id INTEGER REFERENCES wiserfiles_courses(id) ON DELETE SET NULL`,
  // When the earlier cycle was due to close before this one took over, so that
  // deleting this one before it opens puts that back.
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS previous_closes_at TIMESTAMPTZ`,
  `CREATE UNIQUE INDEX IF NOT EXISTS wiserfiles_courses_code_period_key ON wiserfiles_courses (code, institution, period)`,
  `ALTER TABLE wiserfiles_courses DROP CONSTRAINT IF EXISTS wiserfiles_courses_code_institution_key`,

  // ── Reports, and what an assignment sends to the marks table ─────
  // kind 'report': students hand in a PDF, and a person marks it. mark_item is
  // the column it was last sent to, such as 'test:1'.
  `ALTER TABLE wiserfiles_problem_sets ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'code'`,
  `ALTER TABLE wiserfiles_problem_sets ADD COLUMN IF NOT EXISTS instructions TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wiserfiles_problem_sets ADD COLUMN IF NOT EXISTS max_marks INTEGER`,
  `ALTER TABLE wiserfiles_problem_sets ADD COLUMN IF NOT EXISTS mark_item TEXT`,
  // One report for each student. A new file raises the version, so a comment
  // can never land on a file the teacher has not seen.
  `CREATE TABLE IF NOT EXISTS wiserfiles_reports (
    id SERIAL PRIMARY KEY,
    problem_set_id INTEGER NOT NULL REFERENCES wiserfiles_problem_sets(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    file_name TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    project_name TEXT NOT NULL DEFAULT '',
    has_source BOOLEAN NOT NULL DEFAULT FALSE,
    late BOOLEAN NOT NULL DEFAULT FALSE,
    handed_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    score NUMERIC,
    feedback TEXT NOT NULL DEFAULT '',
    marked_by TEXT,
    marked_at TIMESTAMPTZ,
    returned_at TIMESTAMPTZ,
    reopened BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (problem_set_id, user_id)
  )`,
  // Where on the page, as a share of its width and height.
  `CREATE TABLE IF NOT EXISTS wiserfiles_report_comments (
    id SERIAL PRIMARY KEY,
    report_id INTEGER NOT NULL REFERENCES wiserfiles_reports(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL,
    page INTEGER NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    w REAL NOT NULL DEFAULT 0,
    h REAL NOT NULL DEFAULT 0,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_report_comments_report_idx ON wiserfiles_report_comments (report_id)`,
  // How CA and the exam make the final mark (lib/final-mark.ts). Empty until
  // the teacher sets it, and nothing about final marks shows until then.
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS final_rule JSONB`,

  // ── How a course assesses ───────────────────────────────────────
  // What there is to mark and how CA is worked out (lib/assess-store.ts).
  // Empty until the teacher saves a setup: then the usual rule applies.
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS assessment_scheme JSONB`,
  // Practicals are out of 10 unless the teacher says otherwise (the
  // lecturer confirmed that is how they were entered). Only what they are out of
  // changes, never a mark. Where more than a tenth of the marks are above 10,
  // percentages were entered, so those stay out of 100. Settled once.
  `WITH col AS (
     SELECT COALESCE(g.course_id::text, g.id) AS course, s.sort_order, COUNT(m.score) AS marks, COUNT(m.score) FILTER (WHERE m.score > 10) AS above
     FROM wiserfiles_group_sessions s
     JOIN wiserfiles_groups g ON g.id = s.group_id
     LEFT JOIN wiserfiles_assessment_marks m ON m.session_id = s.id
     WHERE s.kind = 'practical' GROUP BY 1, 2
   )
   UPDATE wiserfiles_group_sessions s SET max_marks = CASE WHEN col.above * 10 <= col.marks THEN 10 ELSE 100 END, max_set = TRUE
   FROM wiserfiles_groups g, col
   WHERE g.id = s.group_id AND col.course = COALESCE(g.course_id::text, g.id) AND col.sort_order = s.sort_order AND s.kind = 'practical' AND NOT s.max_set`,

  // ── Timed tests ─────────────────────────────────────────────────
  // A timed test is an assignment with a time limit. A sitting is one student's
  // go at it; started_at is empty when they only have extra time so far.
  `ALTER TABLE wiserfiles_problem_sets ADD COLUMN IF NOT EXISTS time_limit_minutes INTEGER`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_test_sittings (
    problem_set_id INTEGER NOT NULL REFERENCES wiserfiles_problem_sets(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    extra_minutes INTEGER NOT NULL DEFAULT 0,
    started_at TIMESTAMPTZ,
    ends_at TIMESTAMPTZ,
    handed_in_at TIMESTAMPTZ,
    PRIMARY KEY (problem_set_id, user_id)
  )`,
  // The latest code for each question. marked_at is empty until it is marked.
  `CREATE TABLE IF NOT EXISTS wiserfiles_test_answers (
    problem_set_id INTEGER NOT NULL REFERENCES wiserfiles_problem_sets(id) ON DELETE CASCADE,
    challenge_id INTEGER NOT NULL REFERENCES wiserfiles_challenges(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    code TEXT NOT NULL,
    saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    marked_at TIMESTAMPTZ,
    tries INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (problem_set_id, challenge_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_test_answers_waiting_idx ON wiserfiles_test_answers (saved_at) WHERE marked_at IS NULL`,
  // A multiple choice question has test_mode 'choice'. What students choose
  // from is here; which are right is in hidden_tests, as {"right": [0, 2]}.
  `ALTER TABLE wiserfiles_challenges ADD COLUMN IF NOT EXISTS choices JSONB NOT NULL DEFAULT '[]'::jsonb`,

  // Which file a partner is in, so their cursor only shows in that file.
  `ALTER TABLE wiserfiles_collab_presence ADD COLUMN IF NOT EXISTS file_path TEXT NOT NULL DEFAULT ''`,

  // ── Emails about early warning signs ────────────────────────────
  // Off until the lecturer turns them on. A row for each warning, so that a
  // student hears about it once, and not at all if the mark is corrected first.
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS sign_emails BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE TABLE IF NOT EXISTS wiserfiles_sign_emails (
    course_id INTEGER NOT NULL REFERENCES wiserfiles_courses(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    sign TEXT NOT NULL,
    message TEXT NOT NULL,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    tries INTEGER NOT NULL DEFAULT 0,
    sent_at TIMESTAMPTZ,
    PRIMARY KEY (course_id, user_id, sign)
  )`,

  // ── Reminders: deadlines, notices and the calendar link ─────────
  // Off until the lecturer turns them on, like the emails above.
  `ALTER TABLE wiserfiles_courses ADD COLUMN IF NOT EXISTS reminder_emails BOOLEAN NOT NULL DEFAULT FALSE`,
  // When to email a notice to the class. Empty: it is only on the course page.
  `ALTER TABLE wiserfiles_course_notices ADD COLUMN IF NOT EXISTS email_at TIMESTAMPTZ`,
  // One row for each student and assignment ('deadline') or notice ('notice').
  // due_at is the deadline they were told, so a moved one is worth a new email.
  `CREATE TABLE IF NOT EXISTS wiserfiles_reminder_emails (
    kind TEXT NOT NULL,
    item_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    course_id INTEGER NOT NULL REFERENCES wiserfiles_courses(id) ON DELETE CASCADE,
    due_at TIMESTAMPTZ,
    tries INTEGER NOT NULL DEFAULT 0,
    sent_at TIMESTAMPTZ,
    PRIMARY KEY (kind, item_id, user_id)
  )`,
  // The links work without signing in, so each holds its own long secret: a
  // forwarded email can stop the emails but never open the calendar.
  `CREATE TABLE IF NOT EXISTS wiserfiles_reminder_prefs (
    user_id TEXT PRIMARY KEY,
    emails BOOLEAN NOT NULL DEFAULT TRUE,
    stop_token TEXT UNIQUE NOT NULL,
    calendar_token TEXT UNIQUE NOT NULL
  )`,

  // ── Emails an admin sent to frequent users ──────────────────────
  // Who has had what, so that nobody gets the same news twice.
  `CREATE TABLE IF NOT EXISTS wiserfiles_admin_emails (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    sent_by TEXT NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_admin_emails_user_idx ON wiserfiles_admin_emails (user_id, sent_at DESC)`,

  // ── Comments and suggested changes on a project's text ──────────
  // quote and the text around it say where a comment belongs, so it can be
  // found again after edits; first_quote is what the writer saw. replacement
  // is set for a suggested change.
  `CREATE TABLE IF NOT EXISTS wiserfiles_project_comments (
    id SERIAL PRIMARY KEY,
    project_id TEXT NOT NULL,
    parent_id INTEGER REFERENCES wiserfiles_project_comments(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    user_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    replacement TEXT,
    quote TEXT NOT NULL DEFAULT '',
    first_quote TEXT NOT NULL DEFAULT '',
    context_before TEXT NOT NULL DEFAULT '',
    context_after TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open',
    closed_by TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_project_comments_project_idx ON wiserfiles_project_comments (project_id, id)`,

  // ── Earlier versions of a project ───────────────────────────────
  // They used to sit in the project's own row, where each save wiped all but
  // one. That one is brought over; the old column stays, unused.
  `CREATE TABLE IF NOT EXISTS wiserfiles_project_versions (
    id BIGSERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    entries JSONB NOT NULL,
    selected_path TEXT NOT NULL DEFAULT 'main.tex',
    saved_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (user_id, project_id) REFERENCES wiserfiles_research_projects (user_id, id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_project_versions_project_idx ON wiserfiles_project_versions (user_id, project_id, saved_at DESC)`,
  `INSERT INTO wiserfiles_project_versions (user_id, project_id, entries, selected_path, saved_at)
   SELECT p.user_id, p.id, r->'entries', COALESCE(r->>'selectedPath', 'main.tex'), p.updated_at
   FROM wiserfiles_research_projects p, LATERAL (SELECT p.revisions->0 AS r) x
   WHERE jsonb_typeof(p.revisions) = 'array' AND jsonb_typeof(r->'entries') = 'array' AND jsonb_array_length(r->'entries') > 0
     AND NOT EXISTS (SELECT 1 FROM wiserfiles_project_versions v WHERE v.user_id = p.user_id AND v.project_id = p.id)`,

  // ── Sharing a project ───────────────────────────────────────────
  // An invitation owns the link in its email, and a member remembers the link
  // they came in by, so taking back an invitation takes back both.
  `ALTER TABLE wiserfiles_shared_projects ADD COLUMN IF NOT EXISTS project_id TEXT`,
  `UPDATE wiserfiles_shared_projects SET project_id = COALESCE(data->>'id', '') WHERE project_id IS NULL`,
  `CREATE INDEX IF NOT EXISTS wiserfiles_shared_projects_project_idx ON wiserfiles_shared_projects (project_id)`,
  `ALTER TABLE wiserfiles_project_invites ADD COLUMN IF NOT EXISTS share_id TEXT`,
  `ALTER TABLE wiserfiles_project_members ADD COLUMN IF NOT EXISTS via_share TEXT`,
  // The files of a shared project: what was added, and what was taken away.
  // Text is in wiserfiles_collab_docs; pictures are in by_user's folder.
  `CREATE TABLE IF NOT EXISTS wiserfiles_project_files (
    project_id TEXT NOT NULL,
    path TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'file',
    removed BOOLEAN NOT NULL DEFAULT FALSE,
    by_user TEXT NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, path)
  )`,

  // ── Emails about new comments ───────────────────────────────────
  // Empty for comments written before there were such emails.
  `ALTER TABLE wiserfiles_project_comments ADD COLUMN IF NOT EXISTS email_at TIMESTAMPTZ`,
  // Up to which comment someone has had them on screen, and been emailed.
  `CREATE TABLE IF NOT EXISTS wiserfiles_comment_emails (
    project_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    seen_id INTEGER NOT NULL DEFAULT 0,
    sent_id INTEGER NOT NULL DEFAULT 0,
    sent_at TIMESTAMPTZ,
    tries INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (project_id, user_id)
  )`,
  `ALTER TABLE wiserfiles_reminder_prefs ADD COLUMN IF NOT EXISTS comment_emails BOOLEAN NOT NULL DEFAULT TRUE`,
];

let migrationPromise: Promise<void> | null = null;

export function ensureMigrated(): Promise<void> {
  if (!connectionString) {
    return Promise.reject(new Error("DATABASE_URL is not configured."));
  }
  if (!migrationPromise) {
    migrationPromise = (async () => {
      for (const sql of MIGRATIONS) {
        await db.query(sql);
      }
    })().catch((error) => {
      migrationPromise = null; // allow a retry on the next request
      throw error;
    });
  }
  return migrationPromise;
}
