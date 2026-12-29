import { db, ensureMigrated } from "@/lib/db";
import { resolveCohortId, seedChallenges } from "@/lib/challenges";
import { contestBoard, lateStanding, type LateStanding } from "@/lib/contest-board";
import { contestPhase, problemSummary, problemTitle, type Phase } from "@/lib/contest-text";

export type Contest = {
  id: number;
  slug: string;
  name: string;
  description: string;
  startsAt: string | null;
  endsAt: string | null;
  phase: Phase;
  frozen: boolean;
  scoring: "solve" | "icpc";
  teamMode: boolean;
  isPublic: boolean;
  prizes: string[];
  people: number;
  problemIds: number[];
  solved: number;
  joined: boolean;
  isHost: boolean;
  /** The sample that ships with Studio. */
  example: boolean;
  /** Only the host is given the invite code. */
  joinCode: string | null;
  team: { id: number; name: string; joinCode: string } | null;
  /** For a closed contest: where the reader would have come with what they solved since. */
  late: LateStanding | null;
};

export type Problem = { id: number; slug: string; title: string; summary: string; language: "python" | "cpp"; difficulty: "easy" | "medium" | "hard"; points: number; solved: boolean; /** An identical copy of another problem, kept for a contest that uses it. */ copy: boolean };

export type ContestsPage = {
  contests: Contest[];
  problems: Problem[];
  /** The contest that new solves count for, if any. */
  currentId: number | null;
};

/** Everything the Contests page lists, for one reader. Signed out, only public contests. */
export async function loadContestsPage(userId: string | null): Promise<ContestsPage> {
  await ensureMigrated();
  await seedChallenges();
  const reader = userId ?? "";

  const [rows, sets, teams, solves, problems] = await Promise.all([
    db.query(
      `SELECT c.id, c.slug, c.name, c.description, c.starts_at, c.ends_at, c.freeze_at, c.scoring_mode, c.team_mode, c.is_public, c.prizes, c.created_by, c.join_code,
              (SELECT COUNT(*)::int FROM wiserfiles_enrollments e WHERE e.cohort_id = c.id AND e.status = 'active' AND e.role = 'student'
                 AND (c.ends_at IS NULL OR e.joined_at < c.ends_at)) AS people,
              EXISTS (SELECT 1 FROM wiserfiles_enrollments m WHERE m.cohort_id = c.id AND m.user_id = $1 AND m.status = 'active' AND m.role = 'student') AS joined
       FROM wiserfiles_cohorts c
       WHERE c.course_id IS NULL AND c.slug IS NOT NULL
         AND (c.is_public OR ($1 <> '' AND (c.created_by = $1
              OR EXISTS (SELECT 1 FROM wiserfiles_enrollments m WHERE m.cohort_id = c.id AND m.user_id = $1 AND m.status = 'active'))))
       ORDER BY COALESCE(c.starts_at, c.ends_at) DESC NULLS LAST, c.id DESC`,
      [reader]
    ),
    db.query(`SELECT contest_id, challenge_id FROM wiserfiles_contest_challenges ORDER BY contest_id, position`),
    db.query(
      `SELECT t.id, t.contest_id, t.name, t.join_code FROM wiserfiles_teams t JOIN wiserfiles_team_members m ON m.team_id = t.id WHERE m.user_id = $1 ORDER BY t.id`,
      [reader]
    ),
    db.query(
      `SELECT s.cohort_id, s.challenge_id FROM wiserfiles_challenge_solves s
       WHERE s.user_id = $1 OR s.team_id IN (SELECT team_id FROM wiserfiles_team_members WHERE user_id = $1)`,
      [reader]
    ),
    db.query(
      `SELECT id, slug, language, difficulty, points, statement_md FROM wiserfiles_challenges
       ch WHERE course_id IS NULL
         AND (slug !~ '-gen-.+-[2-5]$' OR EXISTS (SELECT 1 FROM wiserfiles_contest_challenges cc WHERE cc.challenge_id = ch.id))
       ORDER BY CASE difficulty WHEN 'easy' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, points, id`
    ),
  ]);

  const setOf = new Map<number, number[]>();
  for (const r of sets.rows) setOf.set(Number(r.contest_id), [...(setOf.get(Number(r.contest_id)) ?? []), Number(r.challenge_id)]);
  const solvedAnywhere = new Set(solves.rows.map((r) => Number(r.challenge_id)));
  const iso = (v: Date | string | null) => (v ? new Date(v).toISOString() : null);

  const contests = rows.rows.map((r): Contest => {
    const id = Number(r.id);
    const problemIds = setOf.get(id) ?? [];
    const here = new Set(solves.rows.filter((s) => Number(s.cohort_id) === id).map((s) => Number(s.challenge_id)));
    const isHost = Boolean(userId) && r.created_by === userId;
    const team = teams.rows.find((t) => Number(t.contest_id) === id);
    const example = r.created_by === "system";
    return {
      id, slug: r.slug, name: r.name, description: r.description || "",
      startsAt: iso(r.starts_at), endsAt: iso(r.ends_at), phase: contestPhase(r.starts_at, r.ends_at),
      frozen: Boolean(r.freeze_at) && new Date(r.freeze_at).getTime() < Date.now(),
      scoring: r.scoring_mode === "icpc" ? "icpc" : "solve",
      teamMode: Boolean(r.team_mode), isPublic: Boolean(r.is_public),
      // The sample's prizes are made up, so nobody should be told they can win them.
      prizes: example || !Array.isArray(r.prizes) ? [] : r.prizes.map((p: { label?: string }) => String(p?.label ?? "")).filter(Boolean),
      people: Number(r.people), problemIds, solved: problemIds.filter((p) => here.has(p)).length,
      joined: Boolean(r.joined), isHost, example,
      joinCode: isHost ? r.join_code : null,
      team: team ? { id: Number(team.id), name: team.name, joinCode: team.join_code } : null,
      late: null,
    };
  // Once it is over, the sample teaches nobody anything.
  }).filter((c) => !(c.example && c.phase === "over" && !c.joined));

  if (userId) {
    await Promise.all(contests.filter((c) => c.joined && c.phase === "over").slice(0, 10).map(async (c) => {
      const row = rows.rows.find((r) => Number(r.id) === c.id)!;
      c.late = await lateStanding(row, userId, await contestBoard({ id: c.id, scoringMode: c.scoring, teamMode: c.teamMode }));
    }));
  }

  const current = userId ? await resolveCohortId(userId) : 0;
  return {
    contests,
    problems: problems.rows.map((r) => ({
      id: Number(r.id), slug: r.slug, title: problemTitle(r.slug), summary: problemSummary(r.statement_md),
      language: r.language, difficulty: r.difficulty, points: Number(r.points), solved: solvedAnywhere.has(Number(r.id)),
      copy: /-gen-.+-[2-5]$/.test(r.slug),
    })),
    currentId: contests.some((c) => c.id === current) ? current : null,
  };
}
