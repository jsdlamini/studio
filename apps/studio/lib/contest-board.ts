// A contest's leaderboard, and where someone who carried on after it closed
// would have come. The second never changes the first.
import { db } from "@/lib/db";

export type BoardEntry = { rank: number; userId: string; displayName: string; points: number; solved: number; penalty?: number };

/** The leaderboard, counting solves up to `until` when it is given. */
export async function contestBoard({ id, scoringMode, teamMode, until = null }: { id: number; scoringMode: string; teamMode: boolean; until?: Date | string | null }): Promise<BoardEntry[]> {
  const board = teamMode
    ? (scoringMode === "icpc"
        ? await db.query(
            `WITH ranked AS (
               SELECT t.id AS team_id, t.name AS display_name,
                      COUNT(s.challenge_id)::int AS solved,
                      COALESCE(SUM(s.penalty_minutes), 0)::int AS total_penalty
               FROM wiserfiles_teams t
               LEFT JOIN wiserfiles_challenge_solves s
                 ON s.team_id = t.id AND s.cohort_id = t.contest_id
                AND (NOT EXISTS (SELECT 1 FROM wiserfiles_contest_challenges cc WHERE cc.contest_id = t.contest_id)
                     OR s.challenge_id IN (SELECT challenge_id FROM wiserfiles_contest_challenges WHERE contest_id = t.contest_id))
                AND ($1::timestamptz IS NULL OR s.solved_at <= $1)
               WHERE t.contest_id = $2
               GROUP BY t.id, t.name
             )
             SELECT *, ROW_NUMBER() OVER (ORDER BY solved DESC, total_penalty ASC, team_id ASC) AS rank
             FROM ranked ORDER BY rank LIMIT 200`,
            [until, id]
          )
        : await db.query(
            `WITH ranked AS (
               SELECT t.id AS team_id, t.name AS display_name,
                      COALESCE(SUM(s.points), 0) AS total_points,
                      COUNT(s.challenge_id)::int AS solved_count,
                      MIN(s.solved_at) AS first_solve_at
               FROM wiserfiles_teams t
               LEFT JOIN wiserfiles_challenge_solves s
                 ON s.team_id = t.id AND s.cohort_id = t.contest_id
                AND (NOT EXISTS (SELECT 1 FROM wiserfiles_contest_challenges cc WHERE cc.contest_id = t.contest_id)
                     OR s.challenge_id IN (SELECT challenge_id FROM wiserfiles_contest_challenges WHERE contest_id = t.contest_id))
                AND ($1::timestamptz IS NULL OR s.solved_at <= $1)
               WHERE t.contest_id = $2
               GROUP BY t.id, t.name
             )
             SELECT *, ROW_NUMBER() OVER (ORDER BY total_points DESC, first_solve_at ASC, team_id ASC) AS rank
             FROM ranked ORDER BY rank LIMIT 200`,
            [until, id]
          ))
    : (scoringMode === "icpc"
        ? await db.query(
            `WITH ranked AS (
               SELECT o.user_id, o.display_name,
                      COUNT(s.challenge_id)::int AS solved,
                      COALESCE(SUM(s.penalty_minutes), 0)::int AS total_penalty
               FROM wiserfiles_leaderboard_opt_in o
               LEFT JOIN wiserfiles_challenge_solves s
                 ON s.user_id = o.user_id AND s.cohort_id = o.cohort_id
                AND (NOT EXISTS (SELECT 1 FROM wiserfiles_contest_challenges cc WHERE cc.contest_id = o.cohort_id)
                     OR s.challenge_id IN (SELECT challenge_id FROM wiserfiles_contest_challenges WHERE contest_id = o.cohort_id))
                AND ($1::timestamptz IS NULL OR s.solved_at <= $1)
               WHERE o.cohort_id = $2 AND o.opted_in = TRUE
                 AND NOT EXISTS (SELECT 1 FROM wiserfiles_enrollments e WHERE e.user_id = o.user_id AND e.cohort_id = o.cohort_id AND e.is_disqualified)
               GROUP BY o.user_id, o.display_name
             )
             SELECT *, ROW_NUMBER() OVER (ORDER BY solved DESC, total_penalty ASC, user_id ASC) AS rank
             FROM ranked ORDER BY rank LIMIT 200`,
            [until, id]
          )
        : await db.query(
            `WITH ranked AS (
               SELECT o.user_id, o.display_name,
                      COALESCE(SUM(s.points), 0) - COALESCE(MAX(h.hint_cost), 0) AS total_points,
                      COUNT(s.challenge_id)::int AS solved_count,
                      MIN(s.solved_at) AS first_solve_at
               FROM wiserfiles_leaderboard_opt_in o
               LEFT JOIN wiserfiles_challenge_solves s
                 ON s.user_id = o.user_id AND s.cohort_id = o.cohort_id
                AND (NOT EXISTS (SELECT 1 FROM wiserfiles_contest_challenges cc WHERE cc.contest_id = o.cohort_id)
                     OR s.challenge_id IN (SELECT challenge_id FROM wiserfiles_contest_challenges WHERE contest_id = o.cohort_id))
                AND ($1::timestamptz IS NULL OR s.solved_at <= $1)
               LEFT JOIN (SELECT user_id, cohort_id, SUM(cost) AS hint_cost FROM wiserfiles_hint_reveals GROUP BY user_id, cohort_id) h
                 ON h.user_id = o.user_id AND h.cohort_id = o.cohort_id
               WHERE o.cohort_id = $2 AND o.opted_in = TRUE
                 AND NOT EXISTS (SELECT 1 FROM wiserfiles_enrollments e WHERE e.user_id = o.user_id AND e.cohort_id = o.cohort_id AND e.is_disqualified)
               GROUP BY o.user_id, o.display_name
             )
             SELECT *, ROW_NUMBER() OVER (ORDER BY total_points DESC, first_solve_at ASC, user_id ASC) AS rank
             FROM ranked ORDER BY rank LIMIT 200`,
            [until, id]
          ));

  const penalties = scoringMode === "icpc";
  return board.rows.map((r) => ({
    rank: Number(r.rank),
    userId: teamMode ? `team-${r.team_id}` : r.user_id,
    displayName: r.display_name,
    points: penalties ? Number(r.solved) : Number(r.total_points),
    solved: Number(r.solved ?? r.solved_count ?? 0),
    penalty: penalties ? Number(r.total_penalty) : undefined,
  }));
}

/** Puts someone in a contest. After it has closed they stay off its leaderboard, which is final. */
export async function enterContest(userId: string, contestId: number, endsAt: Date | string | null, displayName: () => Promise<string>): Promise<{ late: boolean }> {
  const over = Boolean(endsAt) && new Date(endsAt!).getTime() <= Date.now();
  await db.query(
    `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status)
     VALUES ($1, $2, 'student', 'active')
     ON CONFLICT (user_id, cohort_id) DO UPDATE SET status = 'active'${over ? "" : ", joined_at = NOW()"}`,
    [userId, contestId]
  );
  await db.query(`UPDATE wiserfiles_cohorts SET join_code_uses = join_code_uses + 1 WHERE id = $1`, [contestId]);
  if (over) return { late: true };

  // Competitors are on the leaderboard from the start, without a separate step.
  await db.query(
    `INSERT INTO wiserfiles_leaderboard_opt_in (user_id, cohort_id, display_name, opted_in)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (user_id, cohort_id) DO NOTHING`,
    [userId, contestId, await displayName()]
  );
  return { late: false };
}

export type LateStanding = {
  /** They joined after it closed, so they are not on the leaderboard at all. */
  joinedLate: boolean;
  /** Problems solved after it closed. */
  solvedIds: number[];
  /** With those added to anything they earned in time. */
  points: number;
  solved: number;
  penalty: number;
  /** The place that would have given them, and out of how many. */
  position: number;
  of: number;
};

type ClosedContest = { id: number; starts_at: Date | string | null; ends_at: Date | string | null; scoring_mode: string; team_mode: boolean };

/**
 * Where a competitor would have come with what they solved after the contest
 * closed. Null while it is open, and for anyone who is not in it.
 */
export async function lateStanding(contest: ClosedContest, userId: string, entries: BoardEntry[]): Promise<LateStanding | null> {
  if (!contest.ends_at || new Date(contest.ends_at).getTime() > Date.now()) return null;
  const member = await db.query(
    `SELECT joined_at FROM wiserfiles_enrollments
     WHERE cohort_id = $1 AND user_id = $2 AND status = 'active' AND role = 'student' AND NOT is_disqualified`,
    [contest.id, userId]
  );
  if (!member.rows.length) return null;
  const closed = new Date(contest.ends_at);
  const joined = new Date(member.rows[0].joined_at);
  const joinedLate = joined >= closed;

  const inSet = `(NOT EXISTS (SELECT 1 FROM wiserfiles_contest_challenges cc WHERE cc.contest_id = $1)
       OR ch.id IN (SELECT challenge_id FROM wiserfiles_contest_challenges WHERE contest_id = $1))`;
  const [team, tries, hints] = await Promise.all([
    contest.team_mode
      ? db.query(`SELECT t.id FROM wiserfiles_teams t JOIN wiserfiles_team_members m ON m.team_id = t.id WHERE t.contest_id = $1 AND m.user_id = $2 ORDER BY t.id LIMIT 1`, [contest.id, userId])
      : null,
    // Solves after closing are recorded as practice, so they are read from the answers handed in.
    db.query(
      `SELECT s.challenge_id, s.passed, s.created_at, ch.points FROM wiserfiles_submissions s JOIN wiserfiles_challenges ch ON ch.id = s.challenge_id
       WHERE s.user_id = $2 AND NOT s.practice AND ch.course_id IS NULL AND ${inSet} AND (s.cohort_id = $1 OR s.created_at > $3)
       ORDER BY s.created_at, s.id`,
      [contest.id, userId, joinedLate ? joined : closed]
    ),
    db.query(
      `SELECT COALESCE(SUM(h.cost), 0)::int AS cost FROM wiserfiles_hint_reveals h JOIN wiserfiles_challenges ch ON ch.id = h.challenge_id
       WHERE h.user_id = $2 AND ch.course_id IS NULL AND (h.cohort_id = $1 OR (h.revealed_at > $3 AND ${inSet}))`,
      [contest.id, userId, closed]
    ),
  ]);
  const teamId = team?.rows.length ? Number(team.rows[0].id) : null;
  const inTime = await db.query(
    `SELECT s.challenge_id, s.points, COALESCE(s.penalty_minutes, 0) AS penalty
     FROM wiserfiles_challenge_solves s JOIN wiserfiles_challenges ch ON ch.id = s.challenge_id
     WHERE s.cohort_id = $1 AND ${inSet} AND ${teamId ? "s.team_id" : "s.user_id"} = $2`,
    [contest.id, teamId ?? userId]
  );

  let points = 0;
  let penalty = 0;
  const done = new Set<number>();
  for (const s of inTime.rows) {
    done.add(Number(s.challenge_id));
    points += Number(s.points);
    penalty += Number(s.penalty);
  }
  // Someone who joined late is timed from when they joined, as if that were the start.
  const start = contest.starts_at ? (joinedLate ? joined : new Date(contest.starts_at)) : null;
  const wrong = new Map<number, number>();
  const solvedIds: number[] = [];
  for (const t of tries.rows) {
    const id = Number(t.challenge_id);
    if (done.has(id)) continue;
    if (!t.passed) {
      wrong.set(id, (wrong.get(id) ?? 0) + 1);
      continue;
    }
    done.add(id);
    solvedIds.push(id);
    points += Number(t.points);
    if (start) penalty += Math.max(0, Math.floor((new Date(t.created_at).getTime() - start.getTime()) / 60_000)) + 20 * (wrong.get(id) ?? 0);
  }
  // Teams do not pay for hints on the leaderboard, so they do not here either.
  if (!contest.team_mode) points -= Number(hints.rows[0].cost);

  const me = teamId ? `team-${teamId}` : userId;
  const others = entries.filter((e) => e.userId !== me);
  // Level with someone who did it in time counts as behind them.
  const ahead = others.filter((e) =>
    contest.scoring_mode === "icpc" ? e.solved > done.size || (e.solved === done.size && (e.penalty ?? 0) <= penalty) : e.points >= points
  );
  return { joinedLate, solvedIds, points, solved: done.size, penalty, position: ahead.length + 1, of: others.length + 1 };
}
