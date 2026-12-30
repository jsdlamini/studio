// Comments on shared projects against real Postgres (skipped without
// DATABASE_URL): who may write, accept and delete, and that a change is
// accepted once.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));
vi.mock("@/lib/user-roles", () => ({ getEmailsForUsers: async (ids: string[]) => new Map(ids.map((i) => [i, { name: `Dr ${i}`, email: `${i}@x.org` }])) }));

import { DELETE, GET, PATCH, POST } from "@/app/api/project-comments/route";
import { db, ensureMigrated } from "./db";
import { grantProjectAccess, getProjectAccess } from "./project-access";

const anchor = { quote: "the results was good", before: "We saw that ", after: ".", position: 12 };
async function send(user: string, method: "POST" | "PATCH", body: object) {
  session.userId = user;
  const res = await (method === "POST" ? POST : PATCH)(new Request("http://x/", { method, body: JSON.stringify(body) }));
  return { status: res.status, ...(await res.json()) };
}
async function read(user: string, projectId: string) {
  session.userId = user;
  const res = await GET(new Request(`http://x/?projectId=${projectId}`));
  return { status: res.status, ...(await res.json()) };
}
async function remove(user: string, projectId: string, id: number) {
  session.userId = user;
  return (await DELETE(new Request(`http://x/?projectId=${projectId}&id=${id}`, { method: "DELETE" }))).status;
}

describe.skipIf(!process.env.DATABASE_URL)("comments on a project", () => {
  let projectId = "";
  let owner = "";
  let supervisor = "";
  beforeAll(ensureMigrated, 60_000);
  const start = async () => {
    [projectId, owner, supervisor] = [randomUUID(), randomUUID(), randomUUID()];
    await getProjectAccess(owner, projectId);
    await grantProjectAccess(supervisor, projectId, "read");
  };

  it("lets a supervisor who can only read comment, and the student answer and resolve", async () => {
    await start();
    const { id } = await send(supervisor, "POST", { projectId, filePath: "main.tex", anchor, body: "Which results?" });
    expect((await send(owner, "POST", { projectId, parentId: id, body: "Table 2" })).status).toBe(200);
    const seen = await read(supervisor, projectId);
    expect(seen.comments.map((c: { body: string; author: string; parentId: number | null }) => [c.body, c.author, c.parentId])).toEqual([["Which results?", `Dr ${supervisor}`, null], ["Table 2", `Dr ${owner}`, id]]);
    expect([seen.canEdit, (await read(owner, projectId)).canEdit]).toEqual([false, true]);
    expect((await send(owner, "PATCH", { projectId, id, status: "resolved" })).status).toBe(200);
    expect((await send(supervisor, "PATCH", { projectId, id, status: "open" })).status).toBe(200);
  });

  it("lets only people who can edit accept a change, and only once", async () => {
    await start();
    const { id } = await send(supervisor, "POST", { projectId, filePath: "main.tex", anchor, replacement: "the results were good" });
    expect((await send(supervisor, "PATCH", { projectId, id, status: "accepted" })).status).toBe(409);
    const both = await Promise.all([1, 2].map(() => send(owner, "PATCH", { projectId, id, status: "accepted" })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await read(owner, projectId)).comments[0]).toMatchObject({ status: "accepted", closedBy: `Dr ${owner}`, replacement: "the results were good" });
  });

  it("accepts a suggestion that takes words out, and refuses one that changes nothing", async () => {
    await start();
    expect((await send(supervisor, "POST", { projectId, filePath: "main.tex", anchor, replacement: "" })).status).toBe(200);
    expect((await send(supervisor, "POST", { projectId, filePath: "main.tex", anchor, replacement: anchor.quote })).status).toBe(400);
    expect((await send(supervisor, "POST", { projectId, filePath: "main.tex", anchor, body: "  " })).status).toBe(400);
  });

  it("keeps strangers out, and other projects' comments out of reach", async () => {
    await start();
    const { id } = await send(supervisor, "POST", { projectId, filePath: "main.tex", anchor, body: "x" });
    const stranger = randomUUID();
    expect((await read(stranger, projectId)).status).toBe(403);
    expect((await read("", projectId)).status).toBe(401);
    expect((await send(stranger, "POST", { projectId, parentId: id, body: "hi" })).status).toBe(403);
    const theirs = randomUUID();
    expect((await send(stranger, "POST", { projectId: theirs, parentId: id, body: "hi" })).status).toBe(400);
    expect((await send(stranger, "PATCH", { projectId: theirs, id, status: "resolved" })).status).toBe(409);
    expect(await remove(stranger, theirs, id)).toBe(403);
  });

  it("lets people change and delete only their own, and the owner delete any with its replies", async () => {
    await start();
    const { id } = await send(owner, "POST", { projectId, filePath: "main.tex", anchor, body: "mine" });
    await send(supervisor, "POST", { projectId, parentId: id, body: "reply" });
    expect((await send(supervisor, "PATCH", { projectId, id, body: "changed" })).status).toBe(409);
    expect((await send(owner, "PATCH", { projectId, id, body: "changed" })).status).toBe(200);
    expect(await remove(supervisor, projectId, id)).toBe(403);
    expect(await remove(owner, projectId, id)).toBe(200);
    expect((await db.query(`SELECT 1 FROM wiserfiles_project_comments WHERE project_id = $1`, [projectId])).rowCount).toBe(0);
  });

  it("remembers edited words, from editors only", async () => {
    await start();
    const { id } = await send(supervisor, "POST", { projectId, filePath: "main.tex", anchor, body: "x" });
    const moves = [{ id, filePath: "intro.tex", anchor: { ...anchor, quote: "all results were good", position: 40 } }];
    expect((await send(supervisor, "PATCH", { projectId, moves })).status).toBe(403);
    expect((await send(owner, "PATCH", { projectId, moves })).status).toBe(200);
    expect((await read(owner, projectId)).comments[0]).toMatchObject({ filePath: "intro.tex", quote: "all results were good", position: 40, changed: true });
  });
});
