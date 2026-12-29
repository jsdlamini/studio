// The admin dashboard's numbers against real Postgres (skipped without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: "admin" as string | null, calls: 0 }));
vi.mock("@/lib/dashboard-access", () => ({ requireDashboardAccess: async () => ({ userId: "admin", email: "a@example.com", role: "admin", error: null, status: 200 }) }));
const users = {
  getUser: async (id: string) => { clerk.calls++; return person(id); },
  getUserList: async ({ userId }: { userId: string[] }) => { clerk.calls++; return { data: userId.map(person) }; },
};
function person(id: string) {
  return { id, firstName: `Name-${id}`, lastName: "", username: null, primaryEmailAddress: { emailAddress: `${id}@example.com`, verification: { status: "verified" } }, emailAddresses: [] };
}
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: clerk.userId }), clerkClient: async () => ({ users }) }));
vi.mock("@clerk/backend", () => ({ createClerkClient: () => ({ users }) }));

import { GET as analyticsData } from "@/app/api/analytics-data/route";
import { GET as activeUsers } from "@/app/api/admin-active-users/route";
import { GET as personMetrics } from "@/app/api/admin-user-metrics/route";
import { POST as track } from "@/app/api/analytics/route";
import { GET as audiences, POST as sendEmails } from "@/app/api/admin-email-users/route";
import { attention, getOverview, systemChecks, type Overview } from "./admin-overview";
import { db, ensureMigrated } from "./db";

type Row = { user?: string; ip?: string; event?: string; path?: string; tool?: string; detail?: string; referrer?: string; at?: string };
const add = (r: Row) =>
  db.query(
    `INSERT INTO wiserfiles_analytics (event, user_id, ip_hash, path, tool, detail, referrer, country, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'Eswatini', COALESCE($8::timestamptz, NOW()))`,
    [r.event ?? "pageview", r.user ?? "guest", r.ip ?? "1.1.1.1", r.path ?? "/", r.tool ?? "home", r.detail ?? null, r.referrer ?? null, r.at ?? null]
  );
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const report = async (query = "") => (await analyticsData(new Request(`http://x/api/analytics-data?${query}`))).json();
const visit = (ip: string, userId: string) =>
  track(new Request("http://x/api/analytics", { method: "POST", headers: { "x-forwarded-for": ip }, body: JSON.stringify({ event: "pageview", path: "/", tool: "home", userId }) }) as never);

describe.skipIf(!process.env.DATABASE_URL)("admin dashboard", () => {
  beforeAll(async () => { await ensureMigrated(); }, 60_000);
  beforeEach(async () => { await db.query(`DELETE FROM wiserfiles_analytics`); clerk.userId = "admin"; clerk.calls = 0; });

  it("counts only the days that were asked for", async () => {
    await add({}); await add({ at: daysAgo(40), ip: "2.2.2.2" });
    expect((await report("days=15")).totalPageviews).toBe(1);
    expect((await report("days=90")).totalPageviews).toBe(2);
  });

  it("counts a visitor as returning only when they come on another day", async () => {
    await add({ ip: "1.1.1.1" }); await add({ ip: "1.1.1.1", path: "/join" });
    expect((await report()).returningVisitors).toBe(0);
    await add({ ip: "1.1.1.1", at: daysAgo(3) });
    expect((await report()).returningVisitors).toBe(1);
  });

  it("leaves out the PDF tools, which are no longer part of the Studio", async () => {
    await add({ user: "u1" });
    await add({ user: "u2", path: "/research-studio", tool: "research-studio" });
    await db.query(`INSERT INTO wiserfiles_analytics (event, user_id, ip_hash, path, country) VALUES ('pageview', 'u3', '1.1.1.1', '/join', 'Eswatini')`);
    await add({ user: "u3", path: "/contests" });
    for (const event of ["pageview", "merge"]) await add({ user: "old", ip: "9.9.9.9", event, path: "/merge-pdf", tool: "merge-pdf", referrer: "https://tools.example" });
    await add({ user: "u1", path: "/sign-pdf", tool: "sign-pdf" });

    const r = await report();
    expect([r.totalPageviews, r.uniqueVisitors, r.events, r.referrers]).toEqual([4, 3, [], []]);
    expect(r.pages.map((p: { page: string }) => p.page).sort()).toEqual(["Contests", "Home, projects and editor", "Joining a course"]);
    expect(JSON.stringify(r)).not.toMatch(/-pdf/);
    expect(JSON.stringify(await (await activeUsers(new Request("http://x/api/admin-active-users"))).json())).not.toContain('"old"');
    expect((await getOverview()).numbers.activePeople).toBe(3);
    const { metrics } = await (await personMetrics(new Request("http://x/api/admin-user-metrics?userId=u1"))).json();
    expect([metrics.pageviews, metrics.recent.length]).toEqual([1, 1]);
  });

  it("counts two people on one campus network as two visitors", async () => {
    await add({ user: "u1" }); await add({ user: "u2" });
    expect((await report()).uniqueVisitors).toBe(2);
  });

  it("gives every day of the range, in local time, with quiet days as zero", async () => {
    // 23:30 UTC is 01:30 the next morning in Eswatini.
    const late = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const next = new Date(Date.parse(late) + 86_400_000).toISOString().slice(0, 10);
    await add({ at: `${late}T23:30:00Z` });
    const { daily, hourly } = await report("days=15");
    expect(daily).toHaveLength(15);
    expect(daily.filter((d: { count: number }) => d.count).map((d: { date: string }) => d.date)).toEqual([next]);
    expect(hourly).toEqual([{ hour: 1, count: 1 }]);
  });

  it("names people and places in the activity log", async () => {
    await add({ user: "u1", event: "compile", detail: "latex" });
    expect((await report()).recentEvents[0]).toMatchObject({ name: "Name-u1 (u1@example.com)", country: "Eswatini" });
  });

  it("puts visitors in the spreadsheet, and never a formula", async () => {
    await add({ ip: "1.1.1.1", referrer: '=HYPERLINK("http://bad","x")' }); await add({ ip: "2.2.2.2" });
    const csv = await (await analyticsData(new Request("http://x/api/analytics-data?format=csv&days=15"))).text();
    expect(csv).toMatch(/^\d{4}-\d{2}-\d{2},2,2$/m);
    expect(csv).toContain(`"'=HYPERLINK`);
  });

  it("finds non-students even when a hundred students are busier", async () => {
    const group = randomUUID();
    await db.query(`INSERT INTO wiserfiles_groups (id, name) VALUES ($1, 'G')`, [group]);
    const students = Array.from({ length: 101 }, () => randomUUID());
    await db.query(`INSERT INTO wiserfiles_group_members (user_id, group_id) SELECT x, $2 FROM UNNEST($1::text[]) x`, [students, group]);
    await db.query(`INSERT INTO wiserfiles_analytics (event, user_id) SELECT 'compile', x FROM UNNEST($1::text[]) x, generate_series(1, 2)`, [students]);
    await add({ user: "visitor" });
    const { users: found } = await (await activeUsers(new Request("http://x/?days=30&students=0"))).json();
    expect(found.map((u: { user_id: string }) => u.user_id)).toEqual(["visitor"]);
    await db.query(`DELETE FROM wiserfiles_groups WHERE id = $1`, [group]);
  });

  it("records two students who open the same page on the same network", async () => {
    clerk.userId = "s1"; await visit("10.0.0.1", "s1"); await visit("10.0.0.1", "s1");
    clerk.userId = "s2"; await visit("10.0.0.1", "s2");
    expect((await db.query(`SELECT user_id FROM wiserfiles_analytics ORDER BY id`)).rows.map((r) => r.user_id)).toEqual(["s1", "s2"]);
  });

  it("does not let a visitor record activity under another person's name", async () => {
    clerk.userId = null; await visit("10.0.0.2", "s1");
    expect((await db.query(`SELECT user_id FROM wiserfiles_analytics`)).rows).toEqual([{ user_id: "guest" }]);
  });

  it("emails nobody until it is told who, and then only them", async () => {
    vi.stubEnv("RESEND_API_KEY", "test");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => { const m = JSON.parse(String(init.body)); sent.push(m.to[0], m.html); return new Response("{}"); });
    const [stuck, fine] = [randomUUID(), randomUUID()];
    await db.query(`DELETE FROM wiserfiles_research_projects`);
    for (const u of [stuck, fine]) await db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path) VALUES ($1, 'p', 'P', '[]', 'main.tex')`, [u]);
    await add({ user: fine, event: "compile", detail: "latex" });
    const send = (body: object) => sendEmails(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
    const text = { subject: "Hello", body: "See <b>https://a.example/?x=1&y=2</b>" };

    expect(await (await audiences()).json()).toEqual({ all: 2, "no-pdf": 1 });
    expect((await send(text)).status).toBe(400);
    expect((await send({ ...text, audience: "constructor" })).status).toBe(400);
    expect(sent).toEqual([]);
    expect(await (await send({ ...text, audience: "no-pdf" })).json()).toEqual({ sent: 1, failed: [] });
    expect(sent[0]).toBe(`${stuck}@example.com`);
    expect(sent[1]).toContain(`&#60;b&#62;<a href="https://a.example/?x=1&#38;y=2"`);
    expect(await (await send({ ...text, userId: fine })).json()).toEqual({ sent: 1, failed: [] });
    expect(sent[2]).toBe(`${fine}@example.com`);
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
  });

  it("shows each course with its students and what is waiting", async () => {
    const [owner, a, b, c] = Array.from({ length: 4 }, () => randomUUID());
    const course = async (closes: string | null) => Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, owner_id, opens_at, closes_at) VALUES ($1, 'T', $2, $3, $4) RETURNING id`, [randomUUID().slice(0, 8), owner, daysAgo(90), closes])).rows[0].id);
    const [open, closed] = [await course(daysAgo(-3)), await course(daysAgo(1))];
    for (const id of [open, closed]) {
      const cohort = (await db.query(`INSERT INTO wiserfiles_cohorts (name, join_code, created_by, course_id) VALUES ('c', $1, $2, $3) RETURNING id`, [randomUUID(), owner, id])).rows[0].id;
      await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status, joined_at) VALUES ($1, $5, 'student', 'active', NOW()), ($2, $5, 'student', 'active', NOW()), ($3, $5, 'student', 'pending', $6), ($4, $5, 'lecturer', 'active', NOW())`, [a, b, c, owner, cohort, daysAgo(4.5)]);
      await db.query(`INSERT INTO wiserfiles_course_questions (course_id, user_id, body) VALUES ($1, $2, 'Why?')`, [id, a]);
    }
    await add({ user: a }); await add({ user: a, path: "/join" });
    const o = await getOverview();
    const row = o.courses.find((x) => x.id === open)!;
    expect(row).toMatchObject({ state: "open", students: 2, activeStudents: 1, joinRequests: 1, groupRequests: 0, questions: 1, lecturer: `Name-${owner}` });
    expect(o.numbers).toMatchObject({ activePeople: 1, activeBefore: 0 });
    const mine = attention(o, []).filter((i) => i.key.endsWith(`:${open}`) || i.key.endsWith(`:${closed}`));
    expect(mine.map((i) => i.key)).toEqual([`course:${open}`, `closing:${open}`]);
    expect(mine[0]).toMatchObject({ text: `${row.code}: 1 request to join, 1 question without an answer`, detail: `Waiting for 4 days. Lecturer: Name-${owner}` });
    await db.query(`DELETE FROM wiserfiles_courses WHERE owner_id = $1`, [owner]);
  });

  it("tells a stopped code runner from one that refuses our token", async () => {
    const runner = async () => (await systemChecks()).find((c) => c.name === "Code and PDF maker");
    for (const [status, ok] of [[404, true], [401, false], [500, false]] as const) {
      vi.stubGlobal("fetch", async () => new Response("{}", { status }));
      expect((await runner())?.ok).toBe(ok);
    }
    vi.stubGlobal("fetch", async () => { throw new Error("down"); });
    expect(await runner()).toMatchObject({ ok: false, detail: "Not answering" });
    vi.unstubAllGlobals();
  });

  it("puts a broken service first, and stays quiet when all is well", () => {
    const calm: Overview = { courses: [], lowRatings: 0, inTwoGroups: 0, numbers: { activePeople: 0, activeBefore: 0, students: 0, openCourses: 0, pdfs: 90, pdfsFailed: 10 } };
    expect(attention(calm, [{ name: "Email", ok: null, detail: "" }])).toEqual([]);
    const bad = attention({ ...calm, lowRatings: 1, inTwoGroups: 2, numbers: { ...calm.numbers, pdfs: 10 } }, [{ name: "Email", ok: false, detail: "x" }]);
    expect(bad.map((i) => i.text)).toEqual(["Email is not working", "50% of PDFs failed this week", "1 low rating this week", "2 students are in more than one group"]);
  });
});
