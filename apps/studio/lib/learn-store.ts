// Learn progress in the database. Exercises are marked on the server, so XP
// and streaks can't be set from the browser.
import { db, ensureMigrated } from "@/lib/db";
import { isPaperKey, PAPER_XP } from "@/lib/first-paper";
import { bonusIn, bonusOf, challengeKey, coreOf, LEARN_LESSONS, milestoneKey, OLD_EXERCISES, solvedIn, type LearnChallenge, type LearnLesson } from "@/lib/learn-curriculum";
import { advanceStreak, CHALLENGE_XP, currentStreak, DEFAULT_GOAL, GOALS, levelFor, MILESTONE_XP, weekOf, type Streak } from "@/lib/learn-game";
import { solvesByDay, type WeekDay } from "@/lib/score-week";

const EXERCISES = new Map<string, { lesson: LearnLesson; challenge: LearnChallenge }>(
  LEARN_LESSONS.flatMap((lesson) =>
    lesson.challenges.map((challenge) => [challengeKey(lesson, challenge), { lesson, challenge }] as const)
  )
);

export function findExercise(key: string) {
  return EXERCISES.get(key) ?? null;
}

/** XP for an exercise or a front page challenge; null for an unknown key. */
function xpFor(key: string): number | null {
  const exercise = EXERCISES.get(key);
  return exercise ? CHALLENGE_XP[exercise.challenge.level] : isPaperKey(key) ? PAPER_XP : null;
}

/** XP for an exercise of the first version, where every lesson had thirteen:
 *  ten short ones and three real-life problems. Null for any other key. */
function oldXp(key: string): number | null {
  const [lesson, n] = key.split(":");
  if (!/^\d{1,2}$/.test(n ?? "") || Number(n) >= OLD_EXERCISES || !LEARN_LESSONS.some((l) => l.id === lesson)) return null;
  return Number(n) >= 10 ? 25 : 10;
}

export type LearnProgress = {
  solved: string[];
  xp: number;
  todayXp: number;
  goal: number;
  streak: number;
  restDays: number;
  week: WeekDay[];
  today: string;
};

type ProfileRow = { streak: number; rest_days: number; last_active: string | null; daily_goal: number };
const PROFILE_SQL = `SELECT streak, rest_days, to_char(last_active, 'YYYY-MM-DD') AS last_active, daily_goal
  FROM wiserfiles_learn_profiles WHERE user_id = $1`;

function toStreak(row?: ProfileRow): Streak {
  return { streak: row?.streak ?? 0, restDays: row?.rest_days ?? 1, lastActive: row?.last_active ?? null };
}

/** The time zone says which day a challenge was solved on. */
export async function getProgress(userId: string, today: string, timeZone?: unknown): Promise<LearnProgress> {
  await ensureMigrated();
  const week = weekOf(today);
  const [solves, days, profile] = await Promise.all([
    db.query(`SELECT exercise_key, xp, imported, solved_at FROM wiserfiles_learn_solves WHERE user_id = $1 ORDER BY solved_at`, [userId]),
    db.query(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, xp FROM wiserfiles_learn_days WHERE user_id = $1 AND day BETWEEN $2 AND $3`,
      [userId, week[0], week[6]]
    ),
    db.query(PROFILE_SQL, [userId]),
  ]);
  const row = profile.rows[0] as ProfileRow | undefined;
  const xpByDay = new Map(days.rows.map((d) => [d.day as string, Number(d.xp)]));
  const streak = toStreak(row);
  // Work brought over from elsewhere was not done on the day it was saved.
  const own = solves.rows.filter((r) => !r.imported).map((r) => ({ key: r.exercise_key as string, xp: Number(r.xp), at: new Date(r.solved_at) }));
  // The award for a finished milestone is not a challenge of its own: it counts
  // with the challenge that earned it, saved at the same moment.
  const awards = new Set(LEARN_LESSONS.map(milestoneKey));
  const lessonOf = (key: string) => key.slice(0, key.indexOf(":"));
  for (const award of own.filter((s) => awards.has(s.key))) {
    const last = own.find((s) => !awards.has(s.key) && lessonOf(s.key) === lessonOf(award.key) && s.at.getTime() === award.at.getTime());
    if (last) last.xp += award.xp;
  }
  const solvedOn = solvesByDay(own.filter((s) => !awards.has(s.key)), week, timeZone);
  return {
    solved: solves.rows.map((r) => r.exercise_key as string),
    xp: solves.rows.reduce((n, r) => n + Number(r.xp), 0),
    todayXp: xpByDay.get(today) ?? 0,
    goal: row?.daily_goal ?? DEFAULT_GOAL,
    streak: currentStreak(streak, today),
    restDays: streak.restDays,
    week: week.map((day, i) => ({ day, xp: xpByDay.get(day) ?? 0, solves: solvedOn[i] })),
    today,
  };
}

/** Count a try. Doing a solved exercise again is not counted. */
export async function recordAttempt(userId: string, key: string) {
  await ensureMigrated();
  await db.query(
    `INSERT INTO wiserfiles_learn_attempts (user_id, exercise_key, attempts)
     SELECT $1, $2, 1 WHERE NOT EXISTS (SELECT 1 FROM wiserfiles_learn_solves WHERE user_id = $1 AND exercise_key = $2)
     ON CONFLICT (user_id, exercise_key) DO UPDATE SET attempts = wiserfiles_learn_attempts.attempts + 1, updated_at = NOW()`,
    [userId, key]
  );
}

/** Count a hint and return how many this student has had on the exercise. */
export async function recordHint(userId: string, key: string): Promise<number> {
  await ensureMigrated();
  const res = await db.query(
    `INSERT INTO wiserfiles_learn_attempts (user_id, exercise_key, hints) VALUES ($1, $2, 1)
     ON CONFLICT (user_id, exercise_key) DO UPDATE SET hints = wiserfiles_learn_attempts.hints + 1, updated_at = NOW()
     RETURNING hints`,
    [userId, key]
  );
  return Number(res.rows[0].hints);
}

export type Award = {
  xp: number;
  levelUp: boolean;
  goalReached: boolean;
  /** Part of xp: earned for finishing the whole milestone with this solve. */
  milestoneXp?: number;
  /** This solve was the last one, bonuses included. */
  mastered?: boolean;
};

/** Record a solved exercise once. Solving it again earns nothing. */
export async function awardSolve(userId: string, key: string, today: string): Promise<Award> {
  await ensureMigrated();
  const own = xpFor(key);
  if (own === null) throw new Error("Unknown exercise.");
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // The profile row is the lock: two tabs can't both advance the streak.
    await client.query(`INSERT INTO wiserfiles_learn_profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
    const profile = (await client.query(`${PROFILE_SQL} FOR UPDATE`, [userId])).rows[0] as ProfileRow;
    const added = await client.query(
      `INSERT INTO wiserfiles_learn_solves (user_id, exercise_key, xp) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING xp`,
      [userId, key, own]
    );
    if (!added.rows.length) {
      await client.query("COMMIT");
      return { xp: 0, levelUp: false, goalReached: false };
    }
    const lesson = findExercise(key)?.lesson;
    let milestoneXp = 0;
    let mastered = false;
    if (lesson) {
      const rows = await client.query(`SELECT exercise_key FROM wiserfiles_learn_solves WHERE user_id = $1`, [userId]);
      const solved = new Set(rows.rows.map((r) => r.exercise_key as string));
      const finished = solvedIn(lesson, solved) === coreOf(lesson).length;
      mastered = finished && bonusIn(lesson, solved) === bonusOf(lesson).length;
      if (finished && !solved.has(milestoneKey(lesson))) {
        milestoneXp = MILESTONE_XP;
        await client.query(`INSERT INTO wiserfiles_learn_solves (user_id, exercise_key, xp) VALUES ($1, $2, $3)`, [userId, milestoneKey(lesson), milestoneXp]);
      }
    }
    const xp = own + milestoneXp;
    const total = Number(
      (await client.query(`SELECT COALESCE(SUM(xp), 0) AS xp FROM wiserfiles_learn_solves WHERE user_id = $1`, [userId])).rows[0].xp
    );
    const day = Number(
      (
        await client.query(
          `INSERT INTO wiserfiles_learn_days (user_id, day, xp) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, day) DO UPDATE SET xp = wiserfiles_learn_days.xp + EXCLUDED.xp RETURNING xp`,
          [userId, today, xp]
        )
      ).rows[0].xp
    );
    const next = advanceStreak(toStreak(profile), today);
    await client.query(
      `UPDATE wiserfiles_learn_profiles SET streak = $2, rest_days = $3, last_active = $4 WHERE user_id = $1`,
      [userId, next.streak, next.restDays, next.lastActive]
    );
    await client.query("COMMIT");
    return {
      xp,
      levelUp: levelFor(total).level > levelFor(total - xp).level,
      goalReached: day >= profile.daily_goal && day - xp < profile.daily_goal,
      milestoneXp,
      mastered,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function setGoal(userId: string, goal: number) {
  await ensureMigrated();
  if (!(GOALS as readonly number[]).includes(goal)) throw new Error("Unknown goal.");
  await db.query(
    `INSERT INTO wiserfiles_learn_profiles (user_id, daily_goal) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET daily_goal = EXCLUDED.daily_goal`,
    [userId, goal]
  );
}

const importXp = (key: string) => oldXp(key) ?? xpFor(key);

/** Bring over progress an older version kept in the browser. The input lessons
 *  were rewritten since, so those are not carried over. Imported work counts
 *  towards the level but not towards today's goal or the streak. */
export async function importSolves(userId: string, keys: unknown): Promise<number> {
  await ensureMigrated();
  if (!Array.isArray(keys)) return 0;
  const valid = [...new Set(keys)].filter(
    (k): k is string => typeof k === "string" && importXp(k) !== null && !/-input:/.test(k)
  );
  if (!valid.length) return 0;
  const res = await db.query(
    `INSERT INTO wiserfiles_learn_solves (user_id, exercise_key, xp, imported)
     SELECT $1, k, x, TRUE FROM UNNEST($2::text[], $3::int[]) AS t(k, x) ON CONFLICT DO NOTHING RETURNING exercise_key`,
    [userId, valid, valid.map((k) => importXp(k)!)]
  );
  return res.rows.length;
}
