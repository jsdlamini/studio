import { auth, currentUser } from "@clerk/nextjs/server";
import { contestBoard, enterContest, lateStanding } from "@/lib/contest-board";
import { db, ensureMigrated } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

// Public (or member-only) contest page: contest info, problem set, and a
// ranked leaderboard with winners. Hidden tests and starter code are never
// exposed here.
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { userId } = await auth();
  const code = new URL(request.url).searchParams.get("code") || "";

  await ensureMigrated();

  const contest = await db.query(
    `SELECT c.id, c.name, c.slug, c.description, c.starts_at, c.ends_at, c.scoring_mode, c.is_public, c.prizes, c.join_code, c.created_by, c.freeze_at, c.team_mode,
            (SELECT COUNT(*)::int FROM wiserfiles_enrollments e WHERE e.cohort_id = c.id AND e.status = 'active' AND e.role = 'student'
              AND (c.ends_at IS NULL OR e.joined_at < c.ends_at)) AS member_count
     FROM wiserfiles_cohorts c WHERE c.slug = $1`,
    [slug]
  );
  if (!contest.rows.length) return jsonError("Contest not found.", 404);
  const row = contest.rows[0];

  let isMember = false;
  if (userId) {
    const member = await db.query(
      `SELECT 1 FROM wiserfiles_enrollments WHERE cohort_id = $1 AND user_id = $2 AND status = 'active'`,
      [row.id, userId]
    );
    isMember = member.rows.length > 0;
  }

  // Private contests require membership, hosting, or a valid invite code
  // (so a QR/deep link carrying ?code= can open the page and allow joining).
  let canJoin = false;
  if (!row.is_public && !isMember) {
    if (code && code.toUpperCase() === String(row.join_code || "").toUpperCase()) {
      canJoin = true;
    } else {
      return jsonError("This contest is private.", 403);
    }
  }

  const challenges = await db.query(
    `SELECT ch.id, ch.slug, ch.language, ch.difficulty, ch.points, ch.statement_md
     FROM wiserfiles_contest_challenges cc
     JOIN wiserfiles_challenges ch ON ch.id = cc.challenge_id
     WHERE cc.contest_id = $1
     ORDER BY cc.position`,
    [row.id]
  );

  // Mark which challenges the viewer has already solved.
  const solvedSet = new Set<number>();
  if (userId) {
    const solves = await db.query(
      `SELECT challenge_id FROM wiserfiles_challenge_solves WHERE user_id = $1 AND cohort_id = $2`,
      [userId, row.id]
    );
    for (const s of solves.rows) solvedSet.add(Number(s.challenge_id));
  }
  const challengeList = challenges.rows.map((c) => ({ ...c, solved: solvedSet.has(Number(c.id)) }));

  const scoringMode = row.scoring_mode || "solve";
  const teamMode = Boolean(row.team_mode);
  const freezeAt = row.freeze_at || null;
  const ended = row.ends_at ? new Date(row.ends_at).getTime() < Date.now() : false;
  // A frozen board opens up again when the contest ends.
  const frozen = freezeAt ? !ended && new Date(freezeAt).getTime() < Date.now() : false;

  const entries = await contestBoard({ id: row.id, scoringMode, teamMode, until: frozen ? freezeAt : null });
  const late = userId ? await lateStanding(row, userId, entries) : null;

  const prizes = Array.isArray(row.prizes) ? row.prizes : [];
  const winnerCount = prizes.length;
  const leaderboard = entries.map((e) => {
    const won = winnerCount > 0 && e.rank <= winnerCount;
    return { ...e, isWinner: won, prize: won ? prizes[e.rank - 1]?.label || null : null };
  });

  return Response.json({
    contest: {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      scoringMode: row.scoring_mode,
      isPublic: row.is_public,
      teamMode,
      freezeAt: row.freeze_at,
      frozen,
      prizes,
      joinCode: row.is_public ? null : row.join_code, // never leak the code publicly
      memberCount: row.member_count,
      isHost: row.created_by === userId,
      isMember,
      canJoin,
    },
    challenges: challengeList,
    leaderboard,
    late,
  });
}

// Join a public contest directly from its page (frictionless: sign in and go).
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  await ensureMigrated();

  const contest = await db.query(
    `SELECT id, ends_at, is_public, join_code, join_code_expires_at, join_code_max_uses, join_code_uses FROM wiserfiles_cohorts WHERE slug = $1`,
    [slug]
  );
  if (!contest.rows.length) return jsonError("Contest not found.", 404);
  const row = contest.rows[0];

  // Private contests require the invite code (carried by the QR/deep link).
  if (!row.is_public) {
    const code = String((await request.json().catch(() => null))?.code || "").trim().toUpperCase();
    if (!code || code !== String(row.join_code || "").toUpperCase()) {
      return jsonError("This contest is private — enter the invite code to join.", 403);
    }
  }

  if (row.join_code_expires_at && new Date(row.join_code_expires_at).getTime() < Date.now()) {
    return jsonError("Registration has closed for this contest.", 410);
  }
  if (row.join_code_max_uses != null && Number(row.join_code_uses) >= Number(row.join_code_max_uses)) {
    return jsonError("This contest is full.", 410);
  }

  const contestId = Number(row.id);
  const { late } = await enterContest(userId, contestId, row.ends_at, async () => {
    const user = await currentUser();
    return user?.username || user?.firstName || "Competitor";
  });

  return Response.json({ ok: true, contestId, late });
}
