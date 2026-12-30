// Stamps are for good habits, never for marks, and only their owner sees them.
// Each one is kept once earned, so later work can't take it away.
import { db, ensureMigrated } from "@/lib/db";
import { addDays } from "@/lib/learn-game";
import { PAPER_STOPS } from "@/lib/first-paper";

export const STAMPS = [
  { id: "first-words", name: "First words", how: "Solved your first exercise" },
  { id: "first-paper", name: "First paper", how: "Finished the six challenges on the front page" },
  { id: "full-week", name: "Full week", how: "Practised seven days in a row" },
  { id: "early-bird", name: "Early bird", how: "Finished an assignment a day before the deadline" },
  { id: "second-try", name: "Second try", how: "Solved an exercise after getting it wrong" },
  { id: "helping-hand", name: "Helping hand", how: "Three of your answers helped a classmate" },
  { id: "full-wire", name: "Full wire", how: "Everyone in your group finished an assignment" },
  { id: "bug-hunter", name: "Bug hunter", how: "Solved ten exercises that went wrong at first" },
] as const;

export type StampId = (typeof STAMPS)[number]["id"];
export type Stamp = { id: StampId; name: string; how: string; earnedAt: string | null; progress: string };

/** The longest run of days in a row. Days are YYYY-MM-DD, in order. */
export function longestRun(days: string[]): number {
  let best = 0;
  let run = 0;
  days.forEach((day, i) => {
    run = i > 0 && addDays(days[i - 1], 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return best;
}

// Timed tests earn no stamps: a new one would give the marks away early.
const SOLVED_ALL = `(SELECT COUNT(*) FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = ps.id) > 0
  AND NOT EXISTS (SELECT 1 FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = ps.id AND NOT EXISTS (
    SELECT 1 FROM wiserfiles_assignment_work w WHERE w.problem_set_id = ps.id AND w.challenge_id = x.challenge_id
      AND w.user_id = PERSON AND w.tests_total > 0 AND w.best_passed = w.tests_total EXTRA))`;

/** Work out what has been earned, keep anything new, and say what it was. */
export async function awardStamps(userId: string): Promise<{ added: string[]; stamps: Stamp[] }> {
  await ensureMigrated();
  const [solves, days, retried, helped, early, wire, kept] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE exercise_key LIKE 'paper:%')::int AS paper FROM wiserfiles_learn_solves WHERE user_id = $1`, [userId]),
    db.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day FROM wiserfiles_learn_days WHERE user_id = $1 AND xp > 0 ORDER BY day`, [userId]),
    db.query(
      `SELECT COUNT(*)::int AS n FROM wiserfiles_learn_attempts a JOIN wiserfiles_learn_solves s USING (user_id, exercise_key)
       WHERE a.user_id = $1 AND a.attempts > 1 AND NOT s.imported`, [userId]),
    db.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_question_replies WHERE user_id = $1 AND helpful`, [userId]),
    db.query(
      `SELECT 1 FROM wiserfiles_problem_sets ps WHERE ps.course_id IS NOT NULL AND ps.time_limit_minutes IS NULL AND ps.due_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM wiserfiles_assignment_work w WHERE w.problem_set_id = ps.id AND w.user_id = $1)
       AND ${SOLVED_ALL.replace("PERSON", "$1").replace("EXTRA", "AND w.last_at <= ps.due_at - INTERVAL '1 day'")} LIMIT 1`, [userId]),
    db.query(
      `SELECT 1 FROM wiserfiles_group_members me JOIN wiserfiles_groups g ON g.id = me.group_id
       JOIN wiserfiles_problem_sets ps ON ps.course_id = g.course_id AND ps.time_limit_minutes IS NULL
       WHERE me.user_id = $1 AND (SELECT COUNT(*) FROM wiserfiles_group_members m WHERE m.group_id = g.id) > 1
       AND EXISTS (SELECT 1 FROM wiserfiles_assignment_work w WHERE w.problem_set_id = ps.id AND w.user_id = $1)
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_group_members m WHERE m.group_id = g.id AND NOT (${SOLVED_ALL.replace("PERSON", "m.user_id").replace("EXTRA", "")})) LIMIT 1`, [userId]),
    db.query(`SELECT stamp, earned_at FROM wiserfiles_stamps WHERE user_id = $1`, [userId]),
  ]);
  const n = Number(solves.rows[0].n), paper = Number(solves.rows[0].paper), tries = Number(retried.rows[0].n), help = Number(helped.rows[0].n);
  const run = longestRun(days.rows.map((d) => String(d.day)));
  const state: Record<StampId, [boolean, string]> = {
    "first-words": [n > 0, "Any exercise in Learn"],
    "first-paper": [paper >= PAPER_STOPS.length, `${paper} of ${PAPER_STOPS.length} challenges`],
    "full-week": [run >= 7, run ? `Best so far, ${run} day${run === 1 ? "" : "s"}` : "Not started"],
    "early-bird": [early.rows.length > 0, "Your next assignment is a chance"],
    "second-try": [tries > 0, "A wrong answer is the first step"],
    "helping-hand": [help >= 3, `${Math.min(help, 3)} of 3 answers`],
    "full-wire": [wire.rows.length > 0, "With your practical group"],
    "bug-hunter": [tries >= 10, `${Math.min(tries, 10)} of 10 exercises`],
  };
  const earned = new Map(kept.rows.map((r) => [String(r.stamp), new Date(r.earned_at).toISOString()]));
  const added: string[] = [];
  for (const s of STAMPS) {
    if (!state[s.id][0] || earned.has(s.id)) continue;
    const row = await db.query(`INSERT INTO wiserfiles_stamps (user_id, stamp) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING earned_at`, [userId, s.id]);
    earned.set(s.id, new Date(row.rows[0]?.earned_at ?? Date.now()).toISOString());
    if (row.rows.length) added.push(s.name);
  }
  return { added, stamps: STAMPS.map((s) => ({ ...s, earnedAt: earned.get(s.id) ?? null, progress: state[s.id][1] })) };
}

/** After good work: new stamps, or none if they can't be worked out now. */
export const newStamps = (userId: string) => awardStamps(userId).then((r) => r.added, () => [] as string[]);
