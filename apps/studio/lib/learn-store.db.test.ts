import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { db, ensureMigrated } from "./db";
import { challengeKey, coreOf, isFinished, LEARN_LESSONS } from "./learn-curriculum";
import { localDay } from "./learn-game";
import { awardSolve, getProgress, importSolves, setGoal } from "./learn-store";

describe.skipIf(!process.env.DATABASE_URL)("learn progress", () => {
  beforeAll(ensureMigrated, 60_000);

  it("awards each exercise once, even from two tabs at the same time", async () => {
    const user = randomUUID();
    const awards = await Promise.all(Array.from({ length: 5 }, () => awardSolve(user, "py-hello:5", "2026-12-01")));
    expect(awards.reduce((n, a) => n + a.xp, 0)).toBe(10);
    expect(await getProgress(user, "2026-12-01")).toMatchObject({ solved: ["py-hello:5"], xp: 10, todayXp: 10, streak: 1 });
  });

  it("reports the goal once and keeps a streak across days", async () => {
    const user = randomUUID();
    await setGoal(user, 20);
    expect((await awardSolve(user, "py-hello:5", "2026-12-01")).goalReached).toBe(false);
    expect((await awardSolve(user, "py-hello:7", "2026-12-01")).goalReached).toBe(true);
    expect((await awardSolve(user, "py-hello:quotes", "2026-12-01")).goalReached).toBe(false);
    await awardSolve(user, "py-hello:10", "2026-12-02");
    expect(await getProgress(user, "2026-12-03")).toMatchObject({ streak: 2, todayXp: 0, goal: 20 });
  });

  it("imports old progress without inventing exercises or a streak", async () => {
    const user = randomUUID();
    expect(await importSolves(user, ["py-hello:0", "py-hello:0", "nope:1", "py-input:2", 7])).toBe(1);
    expect(await getProgress(user, "2026-12-01")).toMatchObject({ xp: 10, todayXp: 0, streak: 0 });
  });

  it("rewards a finished milestone once, then every bonus", async () => {
    const user = randomUUID();
    const day = "2026-12-01";
    const lesson = LEARN_LESSONS.find((l) => l.id === "py-hello")!;
    const core = coreOf(lesson).map((c) => challengeKey(lesson, c));
    for (const key of core.slice(0, -1)) expect(await awardSolve(user, key, day)).toMatchObject({ milestoneXp: 0, mastered: false });
    expect(await awardSolve(user, core.at(-1)!, day)).toMatchObject({ xp: 30 + 25, milestoneXp: 25, mastered: false });
    expect(await awardSolve(user, "py-hello:house", day)).toMatchObject({ xp: 40, milestoneXp: 0, mastered: false });
    expect(await awardSolve(user, "py-hello:code-print", day)).toMatchObject({ xp: 40, milestoneXp: 0, mastered: true });
    expect(await getProgress(user, day)).toMatchObject({ xp: 120 + 25 + 80, todayXp: 225 });
    // Nine challenges in the week's score, and the award inside the one that earned it.
    const now = localDay(new Date(), "UTC");
    const solves = (await getProgress(user, now, "UTC")).week.flatMap((d) => d.solves);
    expect(solves).toHaveLength(9);
    expect(solves.reduce((n, s) => n + s.xp, 0)).toBe(225);
  });

  it("keeps the XP and the finished lessons of someone who learned before the change", async () => {
    const user = randomUUID();
    for (let i = 0; i < 13; i++) await db.query(`INSERT INTO wiserfiles_learn_solves (user_id, exercise_key, xp) VALUES ($1, $2, $3)`, [user, `py-hello:${i}`, i < 10 ? 10 : 25]);
    const { solved, xp } = await getProgress(user, "2026-12-01");
    const lesson = LEARN_LESSONS.find((l) => l.id === "py-hello")!;
    expect(xp).toBe(175);
    expect(isFinished(lesson, new Set(solved))).toBe(true);
    expect((await awardSolve(user, "py-hello:5", "2026-12-01")).xp).toBe(0);
  });
});
