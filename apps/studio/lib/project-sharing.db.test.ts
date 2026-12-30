// Sharing a project between two people, through the real routes.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.hoisted(() => { process.env.PROJECT_ASSETS_DIR = `${process.env.TMPDIR || "/tmp"}/studio-sharing-test-${process.pid}`; });
const person = (id: string) => ({ id, firstName: id, lastName: "", emailAddresses: [], primaryEmailAddress: { emailAddress: `${id}@example.com`, verification: { status: "verified" } } });
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: session.userId || null }),
}));
vi.mock("@clerk/backend", () => ({
  createClerkClient: () => ({
    users: { getUserList: async (q: { userId?: string[]; emailAddress?: string[] }) => ({ data: (q.userId ?? q.emailAddress!.map((e) => e.split("@")[0])).map(person) }) },
  }),
}));
vi.mock("@/lib/email", () => ({ escapeHtml: (s: string) => s, sendEmail: async () => ({ ok: true }) }));

import { GET as pull, POST as push } from "@/app/api/collab-sync/route";
import { GET as files, POST as changeFiles } from "@/app/api/project-files/route";
import { DELETE as takeBack, GET as sharing, POST as invite } from "@/app/api/project-invites/route";
import { GET as openLink, POST as makeLink } from "@/app/api/share-project/route";
import { db, ensureMigrated } from "./db";
import { getProjectAccess } from "./project-access";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
type Handler = (request: Request) => Promise<Response>;
async function call(user: string, handler: Handler, body: Record<string, unknown> | string, method = "POST") {
  session.userId = user;
  const res = await handler(typeof body === "string" ? new Request(`http://x/api?${body}`, { method: method === "POST" ? "GET" : method }) : new Request("http://x/api", { method, body: JSON.stringify(body) }));
  return { status: res.status, json: await res.json() };
}
const file = (path: string, content: string) => ({ path, kind: "file", content });
const setup = () => {
  const [ann, ben, cat] = ["ann", "ben", "cat"].map((n) => `${n}${randomUUID().slice(0, 6)}`);
  return { ann, ben, cat, id: randomUUID() };
};
async function inviteTo(owner: string, id: string, who: string, accessLevel = "write", entries = [file("main.tex", "start")]) {
  const shareId = (await call(owner, makeLink, { projectData: { id, name: "Paper", entries }, accessLevel })).json.shareId as string;
  const made = await call(owner, invite, { projectId: id, projectName: "Paper", email: `${who}@example.com`, accessLevel, shareId });
  expect(made.status).toBe(200);
  return { shareId, inviteId: Number(made.json.invite.id) };
}
const paths = (json: { files: { path: string; removed: boolean }[] }) => json.files.filter((f) => !f.removed).map((f) => f.path);

describe.skipIf(!process.env.DATABASE_URL)("sharing a project", () => {
  beforeAll(ensureMigrated, 60_000);

  it("takes away access when the invitation is deleted", async () => {
    const { ann, ben, cat, id } = setup();
    const { shareId, inviteId } = await inviteTo(ann, id, ben);
    await call(ben, openLink, `id=${shareId}`);
    await call(cat, openLink, `id=${shareId}`); // The email was passed on.
    expect((await call(ben, push, { projectId: id, filePath: "main.tex", content: "hers", baseRevision: 1 })).status).toBe(200);
    expect((await call(ann, sharing, `projectId=${id}`)).json).toMatchObject({ canManage: true, links: 0, invites: [{ joined: true }], members: [{ you: true }, { email: `${ben}@example.com` }, {}] });

    expect((await call(ben, takeBack, `projectId=${id}&id=${inviteId}`, "DELETE")).status).toBe(403);
    expect((await call(ann, takeBack, `projectId=${id}&id=${inviteId}`, "DELETE")).json).toMatchObject({ removed: 2 });
    for (const user of [ben, cat]) {
      expect(await getProjectAccess(user, id)).toBeNull();
      expect((await call(user, pull, `projectId=${id}&filePath=main.tex`)).status).toBe(403);
      expect((await call(user, files, `projectId=${id}`)).status).toBe(403);
      expect((await call(user, openLink, `id=${shareId}`)).status).toBe(404);
    }
    expect(await getProjectAccess(ann, id)).toBe("owner");

    // An ordinary link does not let them back in. A new invitation does.
    const link = (await call(ann, makeLink, { projectData: { id, name: "Paper", entries: [file("main.tex", "x")] } })).json.shareId;
    expect((await call(ben, openLink, `id=${link}`)).status).toBe(403);
    expect(await getProjectAccess(ben, id)).toBeNull();
    const again = await inviteTo(ann, id, ben, "read");
    expect((await call(ben, openLink, `id=${again.shareId}`)).status).toBe(200);
    expect(await getProjectAccess(ben, id)).toBe("read");
  });

  it("finds people who came in before invitations kept their link", async () => {
    const { ann, ben, id } = setup();
    const { shareId, inviteId } = await inviteTo(ann, id, ben);
    await call(ben, openLink, `id=${shareId}`);
    await db.query(`UPDATE wiserfiles_project_invites SET share_id = NULL WHERE id = $1`, [inviteId]);
    await db.query(`UPDATE wiserfiles_project_members SET via_share = NULL WHERE project_id = $1`, [id]);
    expect((await call(ann, takeBack, `projectId=${id}&id=${inviteId}`, "DELETE")).json.removed).toBe(1);
    expect((await call(ben, openLink, `id=${shareId}`)).status).toBe(403);
  });

  it("removes one person, and turns off links, but never the owner", async () => {
    const { ann, ben, cat, id } = setup();
    const link = (await call(ann, makeLink, { projectData: { id, name: "Paper", entries: [file("main.tex", "x")] } })).json.shareId;
    await call(ben, openLink, `id=${link}`);
    await call(cat, openLink, `id=${link}`);
    expect((await call(ann, takeBack, `projectId=${id}&userId=${ben}`, "DELETE")).json.removed).toBe(1);
    expect((await call(ann, takeBack, `projectId=${id}&userId=${ann}`, "DELETE")).json.removed).toBe(0);
    expect((await call(ann, takeBack, `projectId=${id}&links=1`, "DELETE")).json.removed).toBe(1);
    expect((await call(cat, openLink, `id=${link}`)).status).toBe(404);
    expect(await getProjectAccess(cat, id)).toBe("read");
    expect(await getProjectAccess(ben, id)).toBeNull();
  });

  it("sends files that are added later, and takes away deleted ones", async () => {
    const { ann, ben, id } = setup();
    expect((await call(ann, files, `projectId=${id}`)).json).toEqual({ access: "owner", files: null });
    const { shareId } = await inviteTo(ann, id, ben, "write", [file("main.tex", "start"), file("old.tex", "old")]);
    await call(ben, openLink, `id=${shareId}`);
    expect(paths((await call(ben, files, `projectId=${id}`)).json)).toEqual(["main.tex", "old.tex"]);

    await call(ann, changeFiles, { projectId: id, added: [file("chapters/two.tex", "Two"), file("fig/a.png", PNG), { path: "fig/", kind: "folder", content: "" }], removed: ["old.tex"] });
    expect(paths((await call(ben, files, `projectId=${id}`)).json)).toEqual(["chapters/two.tex", "fig/", "fig/a.png", "main.tex"]);
    expect((await call(ben, files, `projectId=${id}&path=chapters/two.tex`)).json.content).toBe("Two");
    expect((await call(ben, files, `projectId=${id}&path=fig/a.png`)).json.content).toBe(PNG);
    expect((await call(ben, files, `projectId=${id}&path=old.tex`)).json.content).toBe("old");

    // The same link, opened later, gives the project as it is now.
    await call(ann, push, { projectId: id, filePath: "main.tex", content: "newer", baseRevision: 1 });
    const later = (await call(ben, openLink, `id=${shareId}`)).json.project.entries as { path: string; content: string }[];
    expect(later.map((e) => e.path).sort()).toEqual(["chapters/two.tex", "fig/", "fig/a.png", "main.tex"]);
    expect(later.find((e) => e.path === "main.tex")!.content).toBe("newer");
  });

  it("only takes changes from people who may edit, and only inside the project", async () => {
    const { ann, ben, cat, id } = setup();
    const { shareId } = await inviteTo(ann, id, ben, "read");
    await call(ben, openLink, `id=${shareId}`);
    for (const user of [ben, cat]) expect((await call(user, changeFiles, { projectId: id, added: [file("x.tex", "x")], removed: ["main.tex"] })).status).toBe(403);
    const done = await call(ann, changeFiles, { projectId: id, added: [file("../../out.tex", "x"), file("/etc/x", "x"), file("ok.tex", "x")], removed: [] });
    expect(paths(done.json)).toEqual(["main.tex", "ok.tex"]);
    expect((await call(ann, files, `projectId=${id}&path=../secret`)).status).toBe(400);
  });

  it("starts the list for projects that were shared before there was one", async () => {
    const { ann, ben, id } = setup();
    await db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path) VALUES ($1, $2, 'P', $3, 'main.tex')`, [ann, id, JSON.stringify([file("main.tex", "a"), file("added-later.tex", "b")])]);
    await db.query(`INSERT INTO wiserfiles_project_members (project_id, user_id, access) VALUES ($1, $2, 'owner'), ($1, $3, 'write')`, [id, ann, ben]);
    expect(paths((await call(ben, files, `projectId=${id}`)).json)).toEqual(["added-later.tex", "main.tex"]);
    expect((await call(ben, files, `projectId=${id}&path=added-later.tex`)).json.content).toBe("b");
  });
});
