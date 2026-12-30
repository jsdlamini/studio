// Timed tests: a student's sitting, their saved answers, and marking them.
//
// The clock is the database's, never the browser's. Handing in only closes the
// sitting; marking happens in the background, a few answers at a time, so a
// whole class can finish at the same moment.
import { assignmentState, codeHash, getChoiceKey, getExercises, getOwnWork, gradeExercise, STILL_WRITING, type Assignment } from "@/lib/assignment-store";
import { db, ensureMigrated, inTransaction } from "@/lib/db";
import { GRACE_SECONDS, isBlank, questionOrder } from "@/lib/timed-tests";

export type TestPhase = "upcoming" | "ready" | "writing" | "finished" | "missed";
type Exercises = Awaited<ReturnType<typeof getExercises>>;
export type TestView = {
  test: { id: number; title: string; minutes: number; opensAt: string | null; dueAt: string | null; questions: number; choices: number; marks: number; partMarks: boolean };
  phase: TestPhase;
  isTeacher: boolean;
  /** While writing. startedAt also tells one sitting from another in the browser. */
  remainingMs: number;
  startedAt: string | null;
  handedInAt: string | null;
  /** The clock ran out, rather than the student handing in. */
  ranOut: boolean;
  exercises: Exercises;
  answers: { challengeId: number; code: string }[];
  /** After the test closes. Null until then, or while marking goes on. */
  results: Awaited<ReturnType<typeof getOwnWork>> | null;
  marking: boolean;
  /** The test has closed, but someone with extra time is still writing. */
  othersWriting: boolean;
  /** The right answers to multiple choice questions, sent with the results. */
  key: Record<number, number[]> | null;
};

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

async function getSitting(testId: number, userId: string) {
  const r = await db.query(
    `SELECT extra_minutes, started_at, ends_at, handed_in_at,
            GREATEST(0, EXTRACT(EPOCH FROM ends_at - NOW()) * 1000)::float8 AS remaining
     FROM wiserfiles_test_sittings WHERE problem_set_id = $1 AND user_id = $2`,
    [testId, userId]
  );
  const s = r.rows[0];
  const over = Boolean(s?.started_at) && (Boolean(s.handed_in_at) || Number(s.remaining) <= 0);
  return {
    extra: Number(s?.extra_minutes ?? 0),
    started: iso(s?.started_at),
    remaining: over ? 0 : Number(s?.remaining ?? 0),
    handedIn: over ? iso(s.handed_in_at ?? s.ends_at) : null,
    ranOut: over && (!s.handed_in_at || new Date(s.handed_in_at) >= new Date(s.ends_at)),
    over,
  };
}

async function getAnswers(testId: number, userId: string) {
  const r = await db.query(`SELECT challenge_id, code, marked_at FROM wiserfiles_test_answers WHERE problem_set_id = $1 AND user_id = $2`, [testId, userId]);
  return r.rows.map((x) => ({ challengeId: Number(x.challenge_id), code: String(x.code), marked: Boolean(x.marked_at) }));
}

/** What this person may see now. A student gets the questions only once they
 *  have started, and their marks only once the test has closed for everyone. */
export async function getTestView(a: Assignment, userId: string, isTeacher: boolean): Promise<TestView> {
  await ensureMigrated();
  const [all, s] = await Promise.all([getExercises(a.id), getSitting(a.id, userId)]);
  const state = assignmentState(a, Date.now());
  const phase: TestPhase =
    isTeacher ? "ready"
    : s.over ? "finished"
    : s.started ? "writing"
    : state === "upcoming" ? "upcoming"
    : state === "closed" ? "missed"
    : "ready";
  const over = phase === "finished" && state === "closed";
  const othersWriting = over && Boolean((await db.query(`SELECT ${STILL_WRITING} AS yes FROM wiserfiles_problem_sets ps WHERE ps.id = $1`, [a.id])).rows[0]?.yes);
  const closed = over && !othersWriting;
  const answers = phase === "writing" || closed ? await getAnswers(a.id, userId) : [];
  const marking = closed && answers.some((x) => !x.marked);
  return {
    test: {
      id: a.id, title: a.title, minutes: (a.timeLimitMinutes ?? 0) + (isTeacher ? 0 : s.extra), opensAt: a.opensAt, dueAt: a.dueAt,
      questions: all.length, choices: all.filter((e) => e.pick).length, marks: all.reduce((n, e) => n + e.points, 0), partMarks: a.partMarks,
    },
    phase, isTeacher, remainingMs: s.remaining, startedAt: s.started, handedInAt: s.handedIn, ranOut: s.ranOut,
    exercises: isTeacher || phase === "writing" || closed ? questionOrder(all, a.id, userId) : [],
    answers: answers.map(({ challengeId, code }) => ({ challengeId, code })),
    results: closed && !marking ? await getOwnWork(a.id, userId) : null,
    key: closed && !marking ? await getChoiceKey(a.id) : null,
    marking, othersWriting,
  };
}

/** Starts the clock. Starting again changes nothing. False when it isn't open. */
export async function startTest(testId: number, userId: string): Promise<boolean> {
  return inTransaction(async (tx) => {
    // Waits for a lecturer who is saving changes to the questions.
    await tx.query(`SELECT 1 FROM wiserfiles_problem_sets WHERE id = $1 FOR SHARE`, [testId]);
    await tx.query(`INSERT INTO wiserfiles_test_sittings (problem_set_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [testId, userId]);
    await tx.query(
      `UPDATE wiserfiles_test_sittings s SET started_at = NOW(), ends_at = LEAST(
         NOW() + make_interval(mins => ps.time_limit_minutes + s.extra_minutes),
         ps.due_at + make_interval(mins => s.extra_minutes), co.closes_at)
       FROM wiserfiles_problem_sets ps JOIN wiserfiles_courses co ON co.id = ps.course_id
       WHERE s.problem_set_id = $1 AND s.user_id = $2 AND s.started_at IS NULL AND ps.id = s.problem_set_id
         AND ps.time_limit_minutes IS NOT NULL AND (ps.opens_at IS NULL OR ps.opens_at <= NOW())
         AND (ps.due_at IS NULL OR ps.due_at > NOW()) AND (co.closes_at IS NULL OR co.closes_at > NOW())`,
      [testId, userId]
    );
    const r = await tx.query(`SELECT 1 FROM wiserfiles_test_sittings WHERE problem_set_id = $1 AND user_id = $2 AND started_at IS NOT NULL`, [testId, userId]);
    return r.rows.length > 0;
  });
}

export type Answer = { challengeId: number; code: string };
export type Clock = { writing: boolean; remainingMs: number };

/** Keeps the latest code. Once the sitting is over nothing changes. */
export async function saveAnswers(testId: number, userId: string, answers: Answer[]): Promise<Clock> {
  if (answers.length) {
    await db.query(
      `INSERT INTO wiserfiles_test_answers (problem_set_id, challenge_id, user_id, code)
       SELECT $1, x.id, $2, x.code FROM UNNEST($3::int[], $4::text[]) AS x(id, code)
       JOIN wiserfiles_problem_set_challenges psc ON psc.problem_set_id = $1 AND psc.challenge_id = x.id
       WHERE EXISTS (SELECT 1 FROM wiserfiles_test_sittings s WHERE s.problem_set_id = $1 AND s.user_id = $2
                     AND s.handed_in_at IS NULL AND s.ends_at + make_interval(secs => $5) > NOW())
       ON CONFLICT (problem_set_id, challenge_id, user_id) DO UPDATE SET code = EXCLUDED.code, saved_at = NOW(), marked_at = NULL, tries = 0`,
      [testId, userId, answers.map((a) => a.challengeId), answers.map((a) => a.code), GRACE_SECONDS]
    );
  }
  const s = await getSitting(testId, userId);
  return { writing: Boolean(s.started) && !s.over, remainingMs: s.remaining };
}

/** `atZero` is the browser's clock running out. If the student has been given
 *  more time meanwhile, they go on writing. */
export async function handIn(testId: number, userId: string, answers: Answer[], atZero: boolean): Promise<Clock> {
  const now = await saveAnswers(testId, userId, answers);
  if (atZero && now.writing && now.remainingMs > 3_000) return now;
  await db.query(
    `UPDATE wiserfiles_test_sittings SET handed_in_at = CASE WHEN $3 THEN ends_at ELSE LEAST(NOW(), ends_at) END
     WHERE problem_set_id = $1 AND user_id = $2 AND started_at IS NOT NULL AND handed_in_at IS NULL`,
    [testId, userId, atZero]
  );
  void markWaiting();
  return { writing: false, remainingMs: 0 };
}

/** More minutes for one student. Someone who has finished carries on from now. */
export async function giveTime(test: Assignment, userId: string, minutes: number): Promise<void> {
  const member = await db.query(
    `SELECT 1 FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
     WHERE c.course_id = $1 AND e.user_id = $2 AND e.status = 'active' AND e.role = 'student'`,
    [test.courseId, userId]
  );
  if (!member.rows.length) throw new Error("That student is not in this class.");
  await inTransaction(async (tx) => {
    await tx.query(`INSERT INTO wiserfiles_test_sittings (problem_set_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [test.id, userId]);
    const s = (await tx.query(`SELECT started_at FROM wiserfiles_test_sittings WHERE problem_set_id = $1 AND user_id = $2 FOR UPDATE`, [test.id, userId])).rows[0];
    if (!s.started_at && assignmentState(test, Date.now()) === "closed") {
      throw new Error("The test has closed and this student didn't start it. To let them take it, edit the test and set a later closing time.");
    }
    await tx.query(
      `UPDATE wiserfiles_test_sittings SET extra_minutes = extra_minutes + $3,
         ends_at = CASE WHEN started_at IS NULL THEN NULL
                        WHEN handed_in_at IS NULL AND ends_at > NOW() THEN ends_at + make_interval(mins => $3)
                        ELSE NOW() + make_interval(mins => $3) END,
         handed_in_at = NULL
       WHERE problem_set_id = $1 AND user_id = $2`,
      [test.id, userId, minutes]
    );
  });
}

/** More minutes for everyone who is writing now. Says how many that was. */
export async function giveEveryoneTime(testId: number, minutes: number): Promise<number> {
  const r = await db.query(
    `UPDATE wiserfiles_test_sittings SET extra_minutes = extra_minutes + $2, ends_at = ends_at + make_interval(mins => $2)
     WHERE problem_set_id = $1 AND handed_in_at IS NULL AND ends_at > NOW() RETURNING user_id`,
    [testId, minutes]
  );
  return r.rows.length;
}

export type SittingRow = { extra: number; status: "none" | "writing" | "done"; remainingMs: number; handedInAt: string | null; ranOut: boolean };

/** For the lecturer: where each student is, and how much is still to be marked. */
export async function getSittings(testId: number): Promise<{ sittings: Record<string, SittingRow>; waiting: number }> {
  await ensureMigrated();
  const [r, waiting] = await Promise.all([
    db.query(
      `SELECT user_id, extra_minutes, started_at, COALESCE(handed_in_at, ends_at) AS done_at,
              started_at IS NOT NULL AND (handed_in_at IS NOT NULL OR ends_at <= NOW()) AS over,
              COALESCE(handed_in_at >= ends_at, TRUE) AS ran_out,
              GREATEST(0, EXTRACT(EPOCH FROM ends_at - NOW()) * 1000)::float8 AS remaining
       FROM wiserfiles_test_sittings WHERE problem_set_id = $1`, [testId]),
    db.query(
      `SELECT COUNT(*)::int AS n FROM wiserfiles_test_answers a JOIN wiserfiles_test_sittings s USING (problem_set_id, user_id)
       WHERE a.problem_set_id = $1 AND a.marked_at IS NULL AND (s.handed_in_at IS NOT NULL OR s.ends_at <= NOW())`, [testId]),
  ]);
  const sittings: Record<string, SittingRow> = {};
  for (const x of r.rows) {
    sittings[x.user_id] = {
      extra: Number(x.extra_minutes),
      status: x.over ? "done" : x.started_at ? "writing" : "none",
      remainingMs: x.over ? 0 : Number(x.remaining ?? 0),
      handedInAt: x.over ? iso(x.done_at) : null,
      ranOut: Boolean(x.over && x.ran_out),
    };
  }
  return { sittings, waiting: Number(waiting.rows[0].n) };
}

// ── Marking ───────────────────────────────────────────────────────

const CHECK_EVERY = 15_000;
/** The code runner takes four programs at once. One place stays free. */
const AT_ONCE = 3;

type Waiting = { testId: number; challengeId: number; userId: string; code: string; starter: string; tests: string };

async function markOne(w: Waiting): Promise<boolean> {
  const key = [w.testId, w.challengeId, w.userId];
  try {
    if (isBlank(w.code, w.starter)) {
      await db.query(`DELETE FROM wiserfiles_assignment_work WHERE problem_set_id = $1 AND challenge_id = $2 AND user_id = $3`, key);
    } else {
      const g = await gradeExercise(w.challengeId, w.code);
      // The last answer counts, not the best one: a test is handed in once.
      await db.query(
        `INSERT INTO wiserfiles_assignment_work (problem_set_id, challenge_id, user_id, attempts, best_passed, tests_total, best_code, best_late, code_hash)
         VALUES ($1, $2, $3, 1, $4, $5, $6, FALSE, $7)
         ON CONFLICT (problem_set_id, challenge_id, user_id) DO UPDATE SET attempts = 1, best_passed = EXCLUDED.best_passed,
           tests_total = EXCLUDED.tests_total, best_code = EXCLUDED.best_code, best_late = FALSE, code_hash = EXCLUDED.code_hash, last_at = NOW()`,
        [...key, g.passed, g.total, w.code, codeHash(w.code)]
      );
    }
    // Changed meanwhile, by a student who was given more time or a lecturer who
    // corrected the right answer: mark it again.
    await db.query(`UPDATE wiserfiles_test_answers SET marked_at = NOW() WHERE problem_set_id = $1 AND challenge_id = $2 AND user_id = $3 AND code = $4
      AND EXISTS (SELECT 1 FROM wiserfiles_challenges c WHERE c.id = $2 AND c.hidden_tests::text = $5)`, [...key, w.code, w.tests]);
    return true;
  } catch (error) {
    console.error("[timed-tests] not marked yet:", error instanceof Error ? error.message : error);
    await db.query(`UPDATE wiserfiles_test_answers SET tries = tries + 1 WHERE problem_set_id = $1 AND challenge_id = $2 AND user_id = $3`, key).catch(() => undefined);
    return false;
  }
}

// The start-up hook and the routes may load this file separately.
const shared = globalThis as { studioMarkingTests?: boolean };

/** Hands in every sitting whose time is over, then marks what is waiting. An
 *  answer that can't be marked now stays waiting and is tried again. */
export async function markWaiting(): Promise<void> {
  if (shared.studioMarkingTests) return;
  shared.studioMarkingTests = true;
  try {
    await ensureMigrated();
    for (;;) {
      await db.query(
        `UPDATE wiserfiles_test_sittings SET handed_in_at = ends_at
         WHERE handed_in_at IS NULL AND ends_at + make_interval(secs => $1) < NOW()`, [GRACE_SECONDS + 5]);
      const r = await db.query(
        `SELECT a.problem_set_id, a.challenge_id, a.user_id, a.code, c.starter_code, c.hidden_tests::text AS tests
         FROM wiserfiles_test_answers a JOIN wiserfiles_test_sittings s USING (problem_set_id, user_id)
         JOIN wiserfiles_challenges c ON c.id = a.challenge_id
         WHERE a.marked_at IS NULL AND s.handed_in_at IS NOT NULL ORDER BY a.tries, a.saved_at LIMIT 30`);
      const batch: Waiting[] = r.rows.map((x) => ({ testId: Number(x.problem_set_id), challengeId: Number(x.challenge_id), userId: x.user_id, code: x.code, starter: String(x.starter_code ?? ""), tests: String(x.tests) }));
      if (!batch.length) return;
      let marked = 0;
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let w = batch.shift(); w; w = batch.shift()) if (await markOne(w)) marked += 1;
      }));
      if (!marked) return; // The runner is down. The next check tries again.
    }
  } catch (error) {
    console.error("[timed-tests]", error);
  } finally {
    shared.studioMarkingTests = false;
  }
}

/** Runs for as long as the server does, so a closed laptop still hands in. */
export function startTestMarking(): void {
  setInterval(() => void markWaiting(), CHECK_EVERY).unref();
}
