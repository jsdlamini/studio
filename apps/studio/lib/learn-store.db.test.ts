import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ensureMigrated } from "./db";
import { awardSolve, getProgress, importSolves, setGoal } from "./learn-store";

describe.skipIf(!process.env.DATABASE_URL)("learn progress", () => {
  beforeAll(ensureMigrated, 60_000);

  it("awards each exercise once, even from two tabs at the same time", async () => {
    const user = randomUUID();
    const awards = await Promise.all(Array.from({ length: 5 }, () => awardSolve(user, "py-hello:0", "2026-12-01")));
    expect(awards.reduce((n, a) => n + a.xp, 0)).toBe(10);
    expect(await getProgress(user, "2026-12-01")).toMatchObject({ solved: ["py-hello:0"], xp: 10, todayXp: 10, streak: 1 });
  });

  it("reports the goal once and keeps a streak across days", async () => {
    const user = randomUUID();
    await setGoal(user, 20);
    expect((await awardSolve(user, "py-hello:0", "2026-12-01")).goalReached).toBe(false);
    expect((await awardSolve(user, "py-hello:1", "2026-12-01")).goalReached).toBe(true);
    expect((await awardSolve(user, "py-hello:2", "2026-12-01")).goalReached).toBe(false);
    await awardSolve(user, "py-hello:3", "2026-12-02");
    expect(await getProgress(user, "2026-12-03")).toMatchObject({ streak: 2, todayXp: 0, goal: 20 });
  });

  it("imports old progress without inventing exercises or a streak", async () => {
    const user = randomUUID();
    expect(await importSolves(user, ["py-hello:0", "py-hello:0", "nope:1", "py-input:2", 7])).toBe(1);
    expect(await getProgress(user, "2026-12-01")).toMatchObject({ xp: 10, todayXp: 0, streak: 0 });
  });
});
