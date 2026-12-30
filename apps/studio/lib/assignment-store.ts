import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { db, ensureMigrated, inTransaction } from "@/lib/db";
import { exerciseTitle, MIN_COMPARABLE_LENGTH, normalizeCode, windowState, type Exercise, type Student, type WorkRow } from "@/lib/assignments";
import { gradeIoSubmission, seedChallenges, type HiddenTest } from "@/lib/challenges";
import { choiceTitle, markPicks, type ChoiceInput } from "@/lib/multiple-choice";
import { removeReportFiles } from "@/lib/report-files";
import { GRACE_SECONDS } from "@/lib/timed-tests";
import { getEmailsForUsers } from "@/lib/user-roles";

export type Assignment = {
  id: number;
  courseId: number;
  title: string;
  opensAt: string | null;
  dueAt: string | null;
  allowLate: boolean;
  partMarks: boolean;
  /** report: students hand in a PDF, and a person marks it. */
  kind: "code" | "report";
  /** What to write about, and what a report is marked out of. */
  instructions: string;
  maxMarks: number | null;
  /** The column of the marks table it was last sent to, such as "test:1". */
  markItem: string | null;
  /** Set for a timed test, empty for an ordinary assignment. */
  timeLimitMinutes: number | null;
  /** When the course itself closes, which ends every assignment. */
  courseClosesAt: string | null;
};

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const COLUMNS = `ps.id, ps.course_id, ps.title, ps.opens_at, ps.due_at, ps.allow_late, ps.part_marks, ps.time_limit_minutes,
  ps.kind, ps.instructions, ps.max_marks, ps.mark_item,
  (SELECT co.closes_at FROM wiserfiles_courses co WHERE co.id = ps.course_id) AS course_closes_at`;

/** Someone can still change an answer, perhaps on extra time after the test has
 *  closed for the rest. The grace is the one that saving allows. */
export const STILL_WRITING = `EXISTS (SELECT 1 FROM wiserfiles_test_sittings w WHERE w.problem_set_id = ps.id
  AND w.handed_in_at IS NULL AND w.ends_at + make_interval(secs => ${GRACE_SECONDS}) > NOW())`;

/** Where an assignment stands, counting the course's own last day. */
export const assignmentState = (a: Assignment, now: number) =>
  a.courseClosesAt && now >= Date.parse(a.courseClosesAt) ? "closed" as const : windowState(a, now);

function toAssignment(r: Record<string, unknown>): Assignment {
  return {
    id: Number(r.id),
    courseId: Number(r.course_id),
    title: String(r.title),
    opensAt: iso(r.opens_at),
    dueAt: iso(r.due_at),
    allowLate: Boolean(r.allow_late),
    partMarks: Boolean(r.part_marks),
    kind: r.kind === "report" ? "report" : "code",
    instructions: String(r.instructions ?? ""),
    maxMarks: r.max_marks == null ? null : Number(r.max_marks),
    markItem: r.mark_item == null ? null : String(r.mark_item),
    timeLimitMinutes: r.time_limit_minutes == null ? null : Number(r.time_limit_minutes),
    courseClosesAt: iso(r.course_closes_at),
  };
}

const EXERCISE = `c.id, c.slug, c.title, c.language, c.points, c.course_id, c.test_mode, c.choices, c.statement_md,
  jsonb_array_length(c.hidden_tests->'right') AS right_count`;

function toExercise(r: Record<string, unknown>): Exercise {
  return {
    id: Number(r.id),
    title: exerciseTitle(String(r.slug), String(r.title ?? "")),
    language: r.language === "cpp" ? "cpp" : "python",
    points: Number(r.points),
    own: r.course_id != null,
    // Never which ones are right: this goes to students while they write.
    ...(r.test_mode === "choice" ? { options: r.choices as string[], pick: Number(r.right_count) > 1 ? "many" as const : "one" as const } : {}),
  };
}

export async function getAssignment(id: number): Promise<Assignment | null> {
  await ensureMigrated();
  const r = await db.query(`SELECT ${COLUMNS} FROM wiserfiles_problem_sets ps WHERE ps.id = $1`, [id]);
  return r.rows.length ? toAssignment(r.rows[0]) : null;
}

export async function getExercises(assignmentId: number): Promise<(Exercise & { statement: string; starter: string; sample: string })[]> {
  const r = await db.query(
    `SELECT ${EXERCISE}, c.starter_code, c.sample_input
     FROM wiserfiles_problem_set_challenges psc JOIN wiserfiles_challenges c ON c.id = psc.challenge_id
     WHERE psc.problem_set_id = $1 ORDER BY psc.position, c.id`,
    [assignmentId]
  );
  return r.rows.map((x) => ({ ...toExercise(x), statement: x.statement_md, starter: x.starter_code, sample: x.sample_input }));
}

/** The right answers, by question. Only for the lecturer, and for students once
 *  nobody can change an answer any more. */
export async function getChoiceKey(assignmentId: number): Promise<Record<number, number[]>> {
  const r = await db.query(
    `SELECT c.id, c.hidden_tests->'right' AS answers FROM wiserfiles_problem_set_challenges psc JOIN wiserfiles_challenges c ON c.id = psc.challenge_id
     WHERE psc.problem_set_id = $1 AND c.test_mode = 'choice'`,
    [assignmentId]
  );
  return Object.fromEntries(r.rows.map((x) => [Number(x.id), x.answers as number[]]));
}

/** What a lecturer may put in an assignment: the library plus this course's own.
 *  It holds the right answers, so it is never for students. */
export async function listAvailableExercises(courseId: number) {
  await seedChallenges();
  const r = await db.query(
    `SELECT ${EXERCISE}, c.difficulty, c.hidden_tests->'right' AS answers FROM wiserfiles_challenges c
     WHERE test_mode IN ('io', 'choice') AND (course_id = $1 OR (course_id IS NULL AND slug !~ '-gen-.+-[2-5]$'))
       -- Two generated problems repeat a hand-written one: list it once.
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_challenges h
                       WHERE c.slug LIKE '%-gen-%' AND h.slug = regexp_replace(c.slug, '-gen-(.+)-[0-9]+$', '-\\1'))
     ORDER BY (course_id IS NULL), language DESC, CASE difficulty WHEN 'easy' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, slug`,
    [courseId]
  );
  return r.rows.map((x) => ({ ...toExercise(x), difficulty: String(x.difficulty), statement: String(x.statement_md), ...(x.test_mode === "choice" ? { right: x.answers as number[] } : {}) }));
}

export async function createOwnExercise(
  courseId: number,
  e: { title: string; language: "python" | "cpp"; statement: string; starter: string; points: number; tests: HiddenTest[] }
): Promise<number> {
  const r = await db.query(
    `INSERT INTO wiserfiles_challenges (slug, title, language, difficulty, statement_md, starter_code, hidden_tests, points, test_mode, sample_input, course_id)
     VALUES ($1, $2, $3, 'medium', $4, $5, $6::jsonb, $7, 'io', $8, $9) RETURNING id`,
    [`course-${courseId}-${randomBytes(6).toString("hex")}`, e.title, e.language, e.statement, e.starter, JSON.stringify(e.tests), e.points, e.tests[0]?.input ?? "", courseId]
  );
  return Number(r.rows[0].id);
}

/** Adds a multiple choice question (id null) or changes one. Once a student has
 *  started a test with it, only the right answers can change, and what was
 *  already marked is marked again. */
export async function saveChoice(courseId: number, id: number | null, q: ChoiceInput): Promise<{ id: number; title: string; remarked: boolean }> {
  const title = choiceTitle(q.statement);
  const values = [title, q.statement, JSON.stringify(q.options), JSON.stringify({ right: q.right }), q.points];
  if (!id) {
    const r = await db.query(
      `INSERT INTO wiserfiles_challenges (slug, title, language, difficulty, statement_md, choices, hidden_tests, points, test_mode, course_id)
       VALUES ($6, $1, 'python', 'medium', $2, $3::jsonb, $4::jsonb, $5, 'choice', $7) RETURNING id`,
      [...values, `course-${courseId}-${randomBytes(6).toString("hex")}`, courseId]
    );
    return { id: Number(r.rows[0].id), title, remarked: false };
  }
  return inTransaction(async (tx) => {
    // Locked, so that nobody can start a test with it meanwhile.
    await tx.query(
      `SELECT 1 FROM wiserfiles_problem_sets WHERE id IN (SELECT problem_set_id FROM wiserfiles_problem_set_challenges WHERE challenge_id = $1) ORDER BY id FOR UPDATE`, [id]);
    const old = (await tx.query(
      `SELECT statement_md, choices, points, hidden_tests->'right' AS answers FROM wiserfiles_challenges WHERE id = $1 AND course_id = $2 AND test_mode = 'choice' FOR UPDATE`,
      [id, courseId])).rows[0];
    if (!old) throw new Error("Question not found.");
    const started = await tx.query(
      `SELECT 1 FROM wiserfiles_test_sittings s JOIN wiserfiles_problem_set_challenges x USING (problem_set_id) WHERE x.challenge_id = $1 AND s.started_at IS NOT NULL LIMIT 1`, [id]);
    const remarked = started.rows.length > 0;
    if (remarked) {
      if (old.statement_md !== q.statement || Number(old.points) !== q.points || JSON.stringify(old.choices) !== JSON.stringify(q.options)) {
        throw new Error("Students have already started a test with this question. You can still change which answer is right, but not the rest.");
      }
      if (old.answers.length > 1 !== q.right.length > 1) {
        throw new Error(old.answers.length > 1 ? "Students were told to choose several answers, so keep at least two right." : "Students were told to choose one answer, so only one can be right.");
      }
    }
    await tx.query(`UPDATE wiserfiles_challenges SET title = $1, statement_md = $2, choices = $3::jsonb, hidden_tests = $4::jsonb, points = $5 WHERE id = $6`, [...values, id]);
    await tx.query(`UPDATE wiserfiles_test_answers SET marked_at = NULL, tries = 0 WHERE challenge_id = $1`, [id]);
    return { id, title, remarked };
  });
}

export type AssignmentInput = {
  title: string;
  opensAt: string | null;
  dueAt: string | null;
  allowLate: boolean;
  partMarks: boolean;
  timeLimitMinutes?: number | null;
  exerciseIds: number[];
  /** Only for a report. What an assignment is stays as it was created. */
  report?: { instructions: string; maxMarks: number };
};

/** Create (id null) or update. Exercises from another course are refused. */
export async function saveAssignment(courseId: number, userId: string, id: number | null, a: AssignmentInput): Promise<number> {
  await ensureMigrated();
  const allowed = await db.query(
    `SELECT id, test_mode FROM wiserfiles_challenges WHERE id = ANY($1::int[]) AND test_mode IN ('io', 'choice') AND (course_id IS NULL OR course_id = $2)`,
    [a.exerciseIds, courseId]
  );
  if (allowed.rows.length !== a.exerciseIds.length) throw new Error("One of those exercises is not available to this course.");
  // An ordinary assignment shows a mark after each try, so guessing would do.
  if (a.timeLimitMinutes == null && allowed.rows.some((r) => r.test_mode === "choice")) throw new Error("Multiple choice questions only work in a timed test. Make this a timed test, or remove them.");
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const limit = a.timeLimitMinutes ?? null;
    if (id) await refuseIfStarted(client, id, a.exerciseIds, limit !== null);
    const saved = id
      ? await client.query(
          `UPDATE wiserfiles_problem_sets SET title = $3, opens_at = $4, due_at = $5, allow_late = $6, part_marks = $7, time_limit_minutes = $8 WHERE id = $1 AND course_id = $2 AND kind = $9 RETURNING id`,
          [id, courseId, a.title, a.opensAt, a.dueAt, a.allowLate, a.partMarks, limit, a.report ? "report" : "code"]
        )
      : await client.query(
          `INSERT INTO wiserfiles_problem_sets (course_id, created_by, title, opens_at, due_at, allow_late, part_marks, time_limit_minutes, kind) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [courseId, userId, a.title, a.opensAt, a.dueAt, a.allowLate, a.partMarks, limit, a.report ? "report" : "code"]
        );
    if (!saved.rows.length) throw new Error("Assignment not found.");
    const savedId = Number(saved.rows[0].id);
    if (a.report) {
      const over = await client.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_reports WHERE problem_set_id = $1 AND score > $2`, [savedId, a.report.maxMarks]);
      if (Number(over.rows[0].n)) throw new Error(`Some reports already have more than ${a.report.maxMarks} marks. Change those first.`);
      await client.query(`UPDATE wiserfiles_problem_sets SET instructions = $2, max_marks = $3 WHERE id = $1`, [savedId, a.report.instructions, a.report.maxMarks]);
    }
    await client.query(`DELETE FROM wiserfiles_problem_set_challenges WHERE problem_set_id = $1`, [savedId]);
    await client.query(
      `INSERT INTO wiserfiles_problem_set_challenges (problem_set_id, challenge_id, position)
       SELECT $1, x, n FROM UNNEST($2::int[]) WITH ORDINALITY AS t(x, n)`,
      [savedId, a.exerciseIds]
    );
    await client.query("COMMIT");
    return savedId;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Once a student has started a test, its questions stay as they were given. */
async function refuseIfStarted(client: PoolClient, id: number, exerciseIds: number[], timed: boolean) {
  // Locked, so that nobody can start while the questions change.
  const now = await client.query(`SELECT time_limit_minutes FROM wiserfiles_problem_sets WHERE id = $1 FOR UPDATE`, [id]);
  const started = await client.query(`SELECT 1 FROM wiserfiles_test_sittings WHERE problem_set_id = $1 AND started_at IS NOT NULL LIMIT 1`, [id]);
  if (!now.rows.length || !started.rows.length) return;
  const old = await client.query(`SELECT challenge_id FROM wiserfiles_problem_set_challenges WHERE problem_set_id = $1`, [id]);
  const before = old.rows.map((r) => Number(r.challenge_id)).sort().join();
  if (timed !== (now.rows[0].time_limit_minutes !== null) || before !== [...exerciseIds].sort().join()) {
    throw new Error("Students have already started this test, so its questions and type can't change.");
  }
}

export async function deleteAssignment(courseId: number, id: number) {
  const reports = await db.query(`SELECT r.id, r.version FROM wiserfiles_reports r JOIN wiserfiles_problem_sets ps ON ps.id = r.problem_set_id WHERE ps.id = $1 AND ps.course_id = $2`, [id, courseId]);
  await db.query(`DELETE FROM wiserfiles_problem_sets WHERE id = $1 AND course_id = $2`, [id, courseId]);
  for (const r of reports.rows) await removeReportFiles(courseId, Number(r.id), Number(r.version));
}

/** A course's assignments with this person's own progress. Students don't see
 *  one before it opens, except the name and time of a test. How a test went
 *  stays hidden from them until it closes. */
export async function listAssignments(courseIds: number[], userId: string, includeUpcoming: boolean) {
  await ensureMigrated();
  if (!courseIds.length) return [];
  const r = await db.query(
    `SELECT ${COLUMNS},
            -- A report is one thing to do, done once it is handed in.
            CASE WHEN ps.kind = 'report' THEN 1 ELSE (SELECT COUNT(*)::int FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = ps.id) END AS total,
            (SELECT COUNT(*)::int FROM wiserfiles_reports r WHERE r.problem_set_id = ps.id AND r.user_id = $2 AND NOT r.reopened) AS handed_in,
            (SELECT r.score FROM wiserfiles_reports r WHERE r.problem_set_id = ps.id AND r.user_id = $2 AND r.returned_at IS NOT NULL AND NOT r.reopened) AS returned_score,
            (SELECT COUNT(*)::int FROM wiserfiles_assignment_work w
              JOIN wiserfiles_problem_set_challenges x ON x.problem_set_id = w.problem_set_id AND x.challenge_id = w.challenge_id
              WHERE w.problem_set_id = ps.id AND w.user_id = $2 AND w.tests_total > 0 AND w.best_passed = w.tests_total) AS solved,
            (SELECT CASE WHEN s.started_at IS NULL THEN 'none' WHEN s.handed_in_at IS NULL AND s.ends_at > NOW() THEN 'writing' ELSE 'done' END
              FROM wiserfiles_test_sittings s WHERE s.problem_set_id = ps.id AND s.user_id = $2) AS sitting,
            ${STILL_WRITING} AS still_writing
     FROM wiserfiles_problem_sets ps
     WHERE ps.course_id = ANY($1::int[]) AND ($3::boolean OR ps.opens_at IS NULL OR ps.opens_at <= NOW() OR ps.time_limit_minutes IS NOT NULL)
     ORDER BY ps.due_at DESC NULLS FIRST, ps.id DESC`,
    [courseIds, userId, includeUpcoming]
  );
  return r.rows.map((x) => {
    const a = toAssignment(x);
    const state = assignmentState(a, Date.now());
    const hidden = a.timeLimitMinutes !== null && !includeUpcoming && (state !== "closed" || Boolean(x.still_writing));
    return {
      ...a, state, marksHidden: hidden, total: Number(x.total), solved: hidden ? 0 : Number(a.kind === "report" ? x.handed_in : x.solved),
      score: x.returned_score == null ? null : Number(x.returned_score),
      sitting: (x.sitting ?? "none") as "none" | "writing" | "done",
    };
  });
}

export async function getOwnWork(assignmentId: number, userId: string) {
  const r = await db.query(
    `SELECT challenge_id, attempts, best_passed, tests_total, best_code, best_late FROM wiserfiles_assignment_work WHERE problem_set_id = $1 AND user_id = $2`,
    [assignmentId, userId]
  );
  return r.rows.map((x) => ({
    challengeId: Number(x.challenge_id),
    attempts: Number(x.attempts),
    bestPassed: Number(x.best_passed),
    testsTotal: Number(x.tests_total),
    bestCode: String(x.best_code),
    late: Boolean(x.best_late),
  }));
}

export async function gradeExercise(challengeId: number, code: string) {
  const r = await db.query(`SELECT language, hidden_tests, test_mode FROM wiserfiles_challenges WHERE id = $1`, [challengeId]);
  if (r.rows[0]?.test_mode === "choice") return { ...markPicks(code, r.rows[0].hidden_tests.right), failure: null, language: "python" as const };
  const tests = (Array.isArray(r.rows[0]?.hidden_tests) ? r.rows[0].hidden_tests : []) as HiddenTest[];
  const language = r.rows[0]?.language === "cpp" ? ("cpp" as const) : ("python" as const);
  const path = language === "cpp" ? "main.cpp" : "main.py";
  const result = await gradeIoSubmission(language, [{ path, content: code }], path, tests);
  // No exit code means the runner never ran it. That must not cost a try.
  if (result.results.some((x) => x.exitCode === undefined)) throw new Error("The code runner is unavailable right now. Your work was not marked. Try again shortly.");
  const failAt = result.results.findIndex((x) => !x.ok);
  return { passed: result.passed, total: result.total, failure: failAt < 0 ? null : result.results[failAt], language };
}

/** A fingerprint of the program, to compare students. Null when it is too short. */
export function codeHash(code: string): string | null {
  const plain = normalizeCode(code);
  return plain.length >= MIN_COMPARABLE_LENGTH ? createHash("sha256").update(plain).digest("hex") : null;
}

/** Keep the best result. Late work replaces it only when it is better. */
export async function recordWork(a: { assignmentId: number; challengeId: number; userId: string; code: string; passed: number; total: number; late: boolean }) {
  await db.query(
    `INSERT INTO wiserfiles_assignment_work AS w (problem_set_id, challenge_id, user_id, attempts, best_passed, tests_total, best_code, best_late, code_hash)
     VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8)
     ON CONFLICT (problem_set_id, challenge_id, user_id) DO UPDATE SET
       attempts = w.attempts + 1,
       last_at = NOW(),
       tests_total = EXCLUDED.tests_total,
       best_passed = GREATEST(w.best_passed, EXCLUDED.best_passed),
       best_code = CASE WHEN EXCLUDED.best_passed > w.best_passed OR (w.best_passed = 0 AND EXCLUDED.best_passed = 0) THEN EXCLUDED.best_code ELSE w.best_code END,
       best_late = CASE WHEN EXCLUDED.best_passed > w.best_passed THEN EXCLUDED.best_late ELSE w.best_late END,
       code_hash = CASE WHEN EXCLUDED.best_passed > w.best_passed OR (w.best_passed = 0 AND EXCLUDED.best_passed = 0) THEN EXCLUDED.code_hash ELSE w.code_hash END`,
    [a.assignmentId, a.challengeId, a.userId, a.passed, a.total, a.code, a.late, codeHash(a.code)]
  );
}

export async function getClassWork(assignment: Assignment): Promise<{ students: Student[]; work: WorkRow[] }> {
  const members = await db.query(
    `SELECT e.user_id, e.student_id,
            (SELECT to_char(MAX(d.day), 'YYYY-MM-DD') FROM wiserfiles_learn_days d WHERE d.user_id = e.user_id) AS last_practice
     FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
     WHERE c.course_id = $1 AND e.status = 'active' AND e.role = 'student' ORDER BY e.student_id NULLS LAST, e.joined_at`,
    [assignment.courseId]
  );
  const work = await db.query(
    `SELECT user_id, challenge_id, attempts, best_passed, tests_total, best_late, code_hash, last_at
     FROM wiserfiles_assignment_work WHERE problem_set_id = $1`,
    [assignment.id]
  );
  const people = await getEmailsForUsers(members.rows.map((m) => m.user_id as string));
  return {
    students: members.rows.map((m) => ({
      userId: m.user_id,
      studentId: m.student_id || "",
      name: people.get(m.user_id)?.name || people.get(m.user_id)?.email || m.student_id || "Student",
      lastPractice: m.last_practice,
    })),
    work: work.rows.map((w) => ({
      userId: w.user_id,
      challengeId: Number(w.challenge_id),
      attempts: Number(w.attempts),
      bestPassed: Number(w.best_passed),
      testsTotal: Number(w.tests_total),
      late: Boolean(w.best_late),
      codeHash: w.code_hash,
      lastAt: new Date(w.last_at).toISOString(),
    })),
  };
}
