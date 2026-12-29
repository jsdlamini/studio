// The Contests page against real Postgres (skipped without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }), currentUser: async () => ({ firstName: "Thandi" }) }));
vi.mock("@/lib/user-roles", () => ({ isLecturerOrAdmin: async () => true, isCohortLecturer: async () => true }));

import { POST as cohorts } from "@/app/api/cohorts/route";
import { GET as leaderboard } from "@/app/api/leaderboard/route";
import { loadContestsPage } from "./contests";
import { resolveCohortId } from "./challenges";
import { contestBoard, lateStanding } from "./contest-board";
import { db } from "./db";

const id = () => randomUUID().slice(0, 12);
async function post(user: string, body: Record<string, unknown>) {
  session.userId = user;
  const res = await cohorts(new Request("http://x/api", { method: "POST", body: JSON.stringify(body) }));
  return res.json();
}
const find = async (user: string | null, contest: number) => (await loadContestsPage(user)).contests.find((c) => c.id === contest);

describe.skipIf(!process.env.DATABASE_URL)("contests page", () => {
  beforeAll(async () => { await loadContestsPage(null); }, 60_000);

  it("shows a private contest only to its host and those who joined", async () => {
    const [host, student, stranger] = [id(), id(), id()];
    const { contest } = await post(host, { action: "create", name: "Private", challengeSlugs: ["py-hello", "py-sum-two"] });
    expect(await find(host, contest.id)).toMatchObject({ isHost: true, joined: false, joinCode: contest.join_code, people: 0 });
    expect(await find(stranger, contest.id)).toBeUndefined();
    expect(await find(null, contest.id)).toBeUndefined();

    await post(student, { action: "join", joinCode: contest.join_code });
    const seen = await find(student, contest.id);
    expect(seen).toMatchObject({ joined: true, joinCode: null, people: 1, solved: 0, phase: "live" });
    expect((await loadContestsPage(student)).currentId).toBe(contest.id);

    await db.query(`INSERT INTO wiserfiles_challenge_solves (user_id, challenge_id, cohort_id, points) VALUES ($1, $2, $3, 10)`, [student, seen!.problemIds[0], contest.id]);
    const after = await loadContestsPage(student);
    expect(after.contests.find((c) => c.id === contest.id)?.solved).toBe(1);
    expect(after.problems.filter((p) => p.solved)).toHaveLength(1);
  });

  it("lists public contests signed out, without the invite code", async () => {
    const { contest } = await post(id(), { action: "create", name: "Public", isPublic: true, challengeSlugs: ["py-hello"] });
    expect(await find(null, contest.id)).toMatchObject({ joinCode: null, isHost: false, joined: false });
  });

  it("sends points to a contest only while it is open", async () => {
    const [host, student] = [id(), id()];
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const general = await resolveCohortId(student);
    const first = (await post(host, { action: "create", name: "First", challengeSlugs: ["py-hello"] })).contest;
    const second = (await post(host, { action: "create", name: "Second", challengeSlugs: ["py-hello"] })).contest;
    const later = (await post(host, { action: "create", name: "Later", startsAt: at(60), challengeSlugs: ["py-hello"] })).contest;
    for (const c of [first, second, later]) await post(student, { action: "join", joinCode: c.join_code });
    expect(await resolveCohortId(student)).toBe(second.id);
    await post(host, { action: "update", contestId: second.id, endsAt: at(-1) });
    expect(await resolveCohortId(student)).toBe(first.id);
    await post(host, { action: "update", contestId: first.id, endsAt: at(-1) });
    expect(await resolveCohortId(student)).toBe(general);
    expect((await loadContestsPage(student)).currentId).toBeNull();
  });

  it("shows late solvers where they would have come, and leaves the leaderboard alone", async () => {
    const [host, first, second, late] = [id(), id(), id(), id()];
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    for (const scoringMode of ["solve", "icpc"]) {
      // Say hello and sum of two are 10 points each, FizzBuzz is 15.
      const { contest } = await post(host, { action: "create", name: "Closed", scoringMode, startsAt: ago(120), challengeSlugs: ["py-hello", "py-sum-two", "py-fizzbuzz"] });
      for (const user of [first, second]) await post(user, { action: "join", joinCode: contest.join_code });
      const [hello, sum, fizz] = (await find(host, contest.id))!.problemIds;
      const solve = (user: string, problem: number, points: number) => db.query(`INSERT INTO wiserfiles_challenge_solves (user_id, challenge_id, cohort_id, points, penalty_minutes) VALUES ($1, $2, $3, $4, 30)`, [user, problem, contest.id, points]);
      await solve(first, hello, 10);
      await solve(first, fizz, 15);
      await solve(second, hello, 10);
      await db.query(`UPDATE wiserfiles_enrollments SET joined_at = NOW() - INTERVAL '2 hours' WHERE cohort_id = $1`, [contest.id]);
      await post(host, { action: "update", contestId: contest.id, endsAt: ago(60) });

      const row = async () => (await db.query(`SELECT * FROM wiserfiles_cohorts WHERE id = $1`, [contest.id])).rows[0];
      const board = () => contestBoard({ id: contest.id, scoringMode, teamMode: false });
      const standing = async (user: string) => lateStanding(await row(), user, await board());
      const before = await board();
      expect(await standing(late)).toBeNull();

      expect((await post(late, { action: "join", joinCode: contest.join_code })).late).toBe(true);
      expect(await standing(late)).toMatchObject({ joinedLate: true, solvedIds: [], points: 0, position: 3, of: 3 });
      const hand = (user: string, problem: number, passed: boolean, practice = false) => db.query(`INSERT INTO wiserfiles_submissions (user_id, challenge_id, language, passed, practice, created_at) VALUES ($1, $2, 'python', $3, $4, NOW())`, [user, problem, passed, practice]);
      await hand(late, sum, false);
      await hand(late, sum, true);
      await hand(late, sum, true);
      await hand(late, fizz, true, true);
      // Level with second on points counts as behind; fewer penalties counts as ahead.
      expect(await standing(late)).toMatchObject(scoringMode === "solve" ? { points: 10, solved: 1, position: 3 } : { solved: 1, penalty: 20, position: 2 });
      await hand(late, fizz, true);
      await hand(late, hello, true);
      expect(await standing(late)).toMatchObject({ points: 35, solved: 3, position: 1, of: 3 });

      // Someone who competed in time keeps what they had and adds to it.
      await hand(second, hello, true);
      await hand(second, fizz, true);
      await hand(second, sum, true);
      expect(await standing(second)).toMatchObject({ joinedLate: false, points: 35, solved: 3, position: 1, of: 2 });

      expect(await board()).toEqual(before);
      expect(before.map((e) => e.userId)).toEqual([first, second]);
      expect(await find(late, contest.id)).toMatchObject({ joined: true, people: 2, late: { position: 1 } });
      expect((await find(first, contest.id))?.late?.solvedIds).toEqual([]);
    }
  });

  it("opens a frozen leaderboard again when the contest ends", async () => {
    const [host, student] = [id(), id()];
    const { contest } = await post(host, { action: "create", name: "Frozen", challengeSlugs: ["py-hello"] });
    await post(student, { action: "join", joinCode: contest.join_code });
    const past = new Date(Date.now() - 60_000).toISOString();
    const isFrozen = async () => { session.userId = student; return (await (await leaderboard(new Request("http://x/api"))).json()).frozen; };
    await post(host, { action: "update", contestId: contest.id, freezeAt: past });
    expect(await isFrozen()).toBe(true);
    await post(host, { action: "update", contestId: contest.id, endsAt: past });
    expect(await isFrozen()).toBe(false);
  });
});
