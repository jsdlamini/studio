// Emailing frequent users, against real Postgres (skipped without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ admin: true, gone: "" }));
vi.mock("@/lib/dashboard-access", () => ({
  requireDashboardAccess: async () => state.admin ? { userId: "admin", email: "me@example.com", role: "admin", error: null, status: 200 } : { error: "Admin access required.", status: 403 },
}));
const users = {
  getUserList: async ({ userId }: { userId: string[] }) => ({
    data: userId.filter((id) => id !== state.gone).map((id) => ({ id, firstName: "Thandi", lastName: "Nkosi", primaryEmailAddress: { emailAddress: `${id}@example.com` } })),
  }),
};
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: "admin" }), clerkClient: async () => ({ users }) }));
vi.mock("@clerk/backend", () => ({ createClerkClient: () => ({ users }) }));

import { GET, POST } from "@/app/api/admin-email-frequent/route";
import { db, ensureMigrated } from "./db";

const visit = (user: string, daysAgo: number, tool: string | null = "home") =>
  db.query(`INSERT INTO wiserfiles_analytics (event, user_id, ip_hash, path, tool, created_at) VALUES ('pageview', $1, '1', '/', $2, NOW() - $3::int * INTERVAL '1 day')`, [user, tool, daysAgo]);
const list = async (query = "") => (await (await GET(new Request(`http://x/?${query}`))).json()).users;
const send = (body: object) => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ subject: "News", body: "Hello {name}", ...body }) }));

describe.skipIf(!process.env.DATABASE_URL)("emailing frequent users", () => {
  let mail: { to: string[]; subject: string; html: string; text: string }[], status: number;
  beforeAll(async () => { await ensureMigrated(); }, 60_000);
  beforeEach(async () => {
    await db.query(`DELETE FROM wiserfiles_analytics`);
    Object.assign(state, { admin: true, gone: "" });
    mail = []; status = 200;
    vi.stubEnv("RESEND_API_KEY", "test");
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => { mail.push(JSON.parse(String(init.body))); return new Response("{}", { status }); });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("puts those who came on the most days first, PDF tools included", async () => {
    const [often, busy, tools, gone, student] = Array.from({ length: 5 }, () => randomUUID());
    for (const d of [1, 2, 3]) await visit(often, d);
    for (let i = 0; i < 9; i++) await visit(busy, 1);
    for (const d of [1, 2]) await visit(tools, d, "merge-pdf");
    for (const d of [1, 2, 3, 4, 5]) await visit(gone, d);
    await visit(student, 60, null);
    await visit("guest", 1);
    const cohort = (await db.query(`INSERT INTO wiserfiles_cohorts (name, join_code, created_by) VALUES ('c', $1, 'x') RETURNING id`, [randomUUID().slice(0, 8)])).rows[0].id;
    await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status) VALUES ($1, $2, 'student', 'active')`, [student, cohort]);
    state.gone = gone;

    const found = await list("days=90");
    expect(found.map((u: { user_id: string }) => u.user_id)).toEqual([often, tools, busy, student]);
    expect(found.map((u: { studio: boolean; pdfTools: boolean }) => [u.studio, u.pdfTools])).toEqual([[true, false], [false, true], [true, false], [true, false]]);
    expect((await list("days=30")).length).toBe(3);
    expect((await list("days=90&students=0")).length).toBe(3);
  });

  it("sends a test only to the admin, and does not count it", async () => {
    const u = randomUUID();
    await visit(u, 1);
    expect(await (await send({ userId: u, test: true })).json()).toEqual({ sentTo: "me@example.com" });
    expect(mail.map((m) => [m.to, m.text])).toEqual([[["me@example.com"], "Hello Thandi"]]);
    expect((await list())[0].emailedAt).toBeNull();
  });

  it("sends each person one copy, and lets a failed one be tried again", async () => {
    const u = randomUUID();
    await visit(u, 1);
    status = 500;
    expect((await send({ userId: u })).status).toBe(502);
    expect((await list())[0].emailedAt).toBeNull();
    status = 200;
    expect(await (await send({ userId: u })).json()).toEqual({ sent: true });
    expect(await (await send({ userId: u })).json()).toEqual({ already: true });
    expect(mail.length).toBe(2);
    expect(mail[1].to).toEqual([`${u}@example.com`]);
    expect((await list())[0].emailedSubject).toBe("News");
    expect(await (await send({ userId: u, subject: "Other news" })).json()).toEqual({ sent: true });
  });

  it("refuses anyone who is not an admin, and an email with nobody or nothing in it", async () => {
    const u = randomUUID();
    for (const bad of [{}, { userId: u, body: " " }, { userId: u, subject: "" }]) expect((await send(bad)).status).toBe(400);
    state.admin = false;
    expect((await send({ userId: u })).status).toBe(403);
    expect((await GET(new Request("http://x"))).status).toBe(403);
    expect(mail).toEqual([]);
  });
});
