// Emails about comments against real Postgres (skipped without DATABASE_URL).
// Nothing is ever sent: the mail service is a function that writes down what
// it was given.
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ userId: "", down: false }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: state.userId || null }) }));
vi.mock("@/lib/user-roles", () => ({ getEmailsForUsers: async (ids: string[]) => new Map(state.down ? [] : ids.map((i) => [i, { name: `Dr ${i}`, email: `${i}@example.com` }])) }));

import { DELETE, GET, PATCH, POST } from "@/app/api/project-comments/route";
import { POST as stop } from "@/app/api/reminders/stop/route";
import { sendCommentEmails } from "./comment-emails";
import { db, ensureMigrated } from "./db";
import type { EmailResult } from "./email";
import { getProjectAccess, grantProjectAccess } from "./project-access";
import { emailsByToken, getPrefs } from "./reminders";

let mail: { to: string; subject: string; text?: string; key?: string }[];
let answer: EmailResult;
const round = async () => {
  mail = [];
  const r = await sendCommentEmails(async (m) => { if (answer.ok) mail.push(m); return answer; }, 0);
  return { ...r, to: mail.map((m) => m.to.split("@")[0]).sort() };
};
const minutesPass = async (n: number) => {
  await db.query(`UPDATE wiserfiles_project_comments SET email_at = email_at - $1 * INTERVAL '1 minute'`, [n]);
  await db.query(`UPDATE wiserfiles_comment_emails SET sent_at = sent_at - $1 * INTERVAL '1 minute'`, [n]);
};
const call = async (user: string, method: "POST" | "PATCH", body: object) => {
  state.userId = user;
  const res = await (method === "POST" ? POST : PATCH)(new Request("http://x/", { method, body: JSON.stringify(body) }));
  expect(res.status).toBe(200);
  return (await res.json()) as { id: number };
};

describe.skipIf(!process.env.DATABASE_URL)("emails about comments", () => {
  let [projectId, owner, supervisor] = ["", "", ""];
  const comment = (user = supervisor, body = "Which results?", more: object = {}) =>
    call(user, "POST", { projectId, filePath: "main.tex", anchor: { quote: "the results", before: "", after: "", position: 0 }, body, ...more });

  beforeAll(ensureMigrated, 60_000);
  beforeEach(async () => {
    await db.query(`DELETE FROM wiserfiles_project_comments`);
    [projectId, owner, supervisor] = [randomUUID(), randomUUID(), randomUUID()];
    [answer, state.down] = [{ ok: true }, false];
    await getProjectAccess(owner, projectId);
    await grantProjectAccess(supervisor, projectId, "read");
    await db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path) VALUES ($1, $2, 'Rain', '[]', 'main.tex')`, [owner, projectId]);
  });

  it("sends one email for a sitting, once it is quiet, and only to people who can edit", async () => {
    const [coauthor, reader] = [randomUUID(), randomUUID()];
    await grantProjectAccess(coauthor, projectId, "write");
    await grantProjectAccess(reader, projectId, "read");
    await comment();
    await minutesPass(8);
    await comment(supervisor, "And here?");
    await minutesPass(8);
    expect((await round()).to).toEqual([]);
    await minutesPass(3);
    expect((await round()).to).toEqual([owner, coauthor].sort());
    const mine = mail.find((m) => m.to.startsWith(owner))!;
    expect(mine.subject).toBe(`Dr ${supervisor} commented on “Rain”`);
    expect(mine.text).toMatch(/Which results\?[\s\S]*And here\?/);
    expect(mine.text).toContain(`/research-studio?view=editor&project=${projectId}&comments=open`);
    expect((await round()).to).toEqual([]);
  });

  it("does not wait for ever for someone who keeps writing, and then leaves an hour between emails", async () => {
    for (let i = 0; i < 8; i++) { await comment(); await minutesPass(9); }
    expect((await round()).to).toEqual([owner]);
    await comment();
    await minutesPass(30);
    expect((await round()).to).toEqual([]);
    await minutesPass(31);
    expect((await round()).to).toEqual([owner]);
    expect(mail[0].text).toContain("1 new comment.");
  });

  it("leaves out your own comments, and those that were seen, dealt with, deleted or old", async () => {
    await comment(owner);
    const seen = await comment();
    await call(owner, "PATCH", { projectId, seen: seen.id });
    const closed = await comment();
    await call(owner, "PATCH", { projectId, id: closed.id, status: "resolved" });
    const gone = await comment();
    state.userId = supervisor;
    await DELETE(new Request(`http://x/?projectId=${projectId}&id=${gone.id}`, { method: "DELETE" }));
    await minutesPass(11);
    expect((await round()).to).toEqual([]);
    await comment();
    await minutesPass(4 * 24 * 60);
    expect((await round()).to).toEqual([]);
    // Written before Studio sent such emails.
    await comment();
    await db.query(`UPDATE wiserfiles_project_comments SET email_at = NULL`);
    expect((await round()).to).toEqual([]);
  });

  it("tells about a reply, with the words it is about", async () => {
    const { id } = await comment(owner, "Is this right?");
    await call(supervisor, "POST", { projectId, parentId: id, body: "Yes." });
    await minutesPass(11);
    await round();
    expect(mail[0].text).toContain(`Dr ${supervisor} replied about “the results”:\nYes.`);
  });

  it("does not write to someone who was removed, or whose copy is in the bin", async () => {
    const coauthor = randomUUID();
    await grantProjectAccess(coauthor, projectId, "write");
    await comment();
    await minutesPass(11);
    await db.query(`UPDATE wiserfiles_project_members SET access = 'removed' WHERE user_id = $1`, [coauthor]);
    await db.query(`INSERT INTO wiserfiles_bin (id, kind, ref_id, owner_id, deleted_by, name) VALUES ($1, 'project', $2, $3, $3, 'Rain')`, [randomUUID(), projectId, owner]);
    expect((await round()).to).toEqual([]);
  });

  it("gives someone without a copy of their own the link they came in by", async () => {
    const [coauthor, share] = [randomUUID(), randomUUID()];
    await db.query(`INSERT INTO wiserfiles_shared_projects (id, data, granted_access, project_id) VALUES ($1, '{"name":"Rain, shared"}', 'write', $2)`, [share, projectId]);
    await grantProjectAccess(coauthor, projectId, "write", share);
    await comment(owner);
    await minutesPass(11);
    expect((await round()).to).toEqual([coauthor]);
    expect(mail[0].subject).toContain("“Rain, shared”");
    expect(mail[0].text).toContain(`/research-studio?share=${share}&comments=open`);
  });

  it("stops from the link in the email or in Studio, without stopping course emails", async () => {
    vi.stubEnv("RESEND_API_KEY", "x");
    const choice = async (user: string) => { state.userId = user; return (await (await GET(new Request(`http://x/?projectId=${projectId}`))).json()).emails; };
    expect([await choice(owner), await choice(supervisor)]).toEqual([true, null]);
    const { stopToken } = await getPrefs(owner);
    const form = new FormData();
    form.set("List-Unsubscribe", "One-Click");
    expect((await stop(new Request(`http://x/api?token=${stopToken}&about=comments`, { method: "POST", body: form }))).status).toBe(200);
    expect([await emailsByToken(stopToken, "comments"), await emailsByToken(stopToken, "courses"), await choice(owner)]).toEqual([false, true, false]);
    await comment();
    await minutesPass(11);
    expect((await round()).to).toEqual([]);
    await call(owner, "PATCH", { projectId, emails: true });
    expect((await round()).to).toEqual([owner]);
    vi.unstubAllEnvs();
  });

  it("tries again after a fault, and gives up on an address that is always refused", async () => {
    await comment();
    await minutesPass(11);
    answer = { ok: false, detail: "limit", later: true };
    for (let i = 0; i < 6; i++) expect((await round()).stopped).toBe(true);
    state.down = true;
    expect(await round()).toMatchObject({ sent: 0, stopped: false });
    state.down = false;
    answer = { ok: false, detail: "bad address" };
    for (let i = 0; i < 4; i++) await round();
    answer = { ok: true };
    expect((await round()).to).toEqual([owner]);

    await comment();
    await minutesPass(61);
    answer = { ok: false, detail: "bad address" };
    for (let i = 0; i < 5; i++) await round();
    answer = { ok: true };
    expect((await round()).to).toEqual([]);
    await comment(supervisor, "A later one");
    await minutesPass(61);
    await round();
    expect(mail[0].text).toContain("1 new comment.");
  });

  it("sends once when two rounds run together", async () => {
    await comment();
    await minutesPass(11);
    const both: string[] = [];
    await Promise.all([1, 2].map(() => sendCommentEmails(async (m) => { both.push(m.to); return { ok: true }; }, 0)));
    expect(both).toHaveLength(1);
  });
});
