// The Contests page against real Postgres (skipped without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }), currentUser: async () => ({ firstName: "Thandi" }) }));
vi.mock("@/lib/user-roles", () => ({ isLecturerOrAdmin: async () => true, isCohortLecturer: async () => true }));

import { POST as cohorts } from "@/app/api/cohorts/route";
import { GET as leaderboard } from "@/app/api/leaderboard/route";
import { loadContestsPage } from "./contests";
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
