// What counts as using each part, against real Postgres (skipped without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));

import { GET } from "@/app/api/home-use/route";
import { db, ensureMigrated } from "./db";
import { homeUse } from "./home-use";

const event = (user: string, name: string, path: string, daysAgo: number) =>
  db.query(`INSERT INTO wiserfiles_analytics (event, path, user_id, created_at) VALUES ($1, $2, $3, NOW() - $4::int * INTERVAL '1 day')`, [name, path, user, daysAgo]);

describe.skipIf(!process.env.DATABASE_URL)("what a person uses", () => {
  beforeAll(ensureMigrated, 60_000);

  it("counts days, not visits, and recent days for more", async () => {
    const user = randomUUID();
    for (const [path, ago] of [["/course/1", 0], ["/course/2", 0], ["/course/1/assignment/3", 14], ["/", 1], ["/contests", 2], ["/course/1", 90]] as const) await event(user, "pageview", path, ago);
    await event(user, "project-open", "/", 28);
    const use = await homeUse(user);
    expect(use.courses.days).toBe(2);
    expect(use.courses.score).toBeCloseTo(1.5);
    expect(use.projects.days).toBe(1);
    expect(use.projects.score).toBeCloseTo(0.25);
    expect(use.practice).toEqual({ days: 0, score: 0 });
  });

  it("knows projects and practice from the saved work too, once a day", async () => {
    const user = randomUUID();
    await db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path) VALUES ($1, 'a', 'A', '[]', 'main.tex')`, [user]);
    await event(user, "compile", "/", 0);
    await db.query(`INSERT INTO wiserfiles_learn_days (user_id, day, xp) VALUES ($1, CURRENT_DATE, 10), ($1, CURRENT_DATE - 1, 0)`, [user]);
    const use = await homeUse(user);
    expect(use.projects.days).toBe(1);
    expect(use.practice.days).toBe(1);
  });

  it("tells a person only about themselves", async () => {
    const [mine, other] = [randomUUID(), randomUUID()];
    await event(other, "pageview", "/course/1", 0);
    session.userId = mine;
    expect((await (await GET()).json()).courses.days).toBe(0);
    session.userId = "";
    expect((await GET()).status).toBe(401);
  });
});
