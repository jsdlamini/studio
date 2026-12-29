// The project list and single projects against real Postgres (skipped without
// DATABASE_URL): the list stays small, and nobody reaches another's project.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));

import { GET as list, POST as save } from "@/app/api/research-projects/route";
import { DELETE, GET, PATCH } from "@/app/api/research-projects/[id]/route";
import { db, ensureMigrated } from "./db";
import { summarizeFiles } from "./project-list";

const id = () => randomUUID().slice(0, 12);
const file = (path: string, content: string) => ({ path, kind: "file", content });
async function add(user: string, entries: unknown[], name = "P") {
  session.userId = user;
  const project = { id: id(), name, entries, selectedPath: "main.tex", lastCompileAt: "x", updatedAt: new Date().toISOString() };
  expect((await save(new Request("http://x/", { method: "POST", body: JSON.stringify(project) }))).status).toBe(200);
  return project.id;
}
async function call(user: string, handler: typeof GET, projectId: string, body?: unknown) {
  session.userId = user;
  const res = await handler(new Request("http://x/", { method: body ? "PATCH" : "GET", body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve({ id: projectId }) });
  return { status: res.status, ...(await res.json()) };
}
async function cards(user: string) {
  session.userId = user;
  const res = await list(new Request("http://x/api/research-projects?view=list"));
  const text = await res.text();
  return { text, projects: JSON.parse(text).projects };
}

describe.skipIf(!process.env.DATABASE_URL)("your projects", () => {
  beforeAll(ensureMigrated, 60_000);

  it("lists what the cards show, without the files", async () => {
    const user = id();
    const tex = [{ path: "figures/", kind: "folder", content: "" }, file("refs.bib", "@book{x}"), file("main.tex", `one\ntwo\n3\n4\n5\n6\n${"z".repeat(500_000)}`)];
    const kinds = { latex: tex, python: [file("a.csv", "1"), file("main.py", "print(1)")], cpp: [file("src/x.cpp", "int main(){}")] };
    for (const [name, entries] of Object.entries(kinds)) await add(user, entries, name);
    const { text, projects } = await cards(user);
    expect(text.length).toBeLessThan(2_000);
    expect(projects.map((p: { name: string }) => p.name)).toEqual(["cpp", "python", "latex"]);
    for (const p of projects) {
      expect(p.type).toBe(p.name);
      expect({ fileCount: p.fileCount, snippet: p.snippet }).toEqual(summarizeFiles(kinds[p.name as keyof typeof kinds]));
    }
  });

  it("still lists a project whose files are damaged", async () => {
    const user = id();
    await db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path) VALUES ($1, $2, 'odd', '{}', 'main.tex'), ($1, $3, 'empty', '[]', 'main.tex')`, [user, id(), id()]);
    expect((await cards(user)).projects.map((p: { fileCount: number }) => p.fileCount)).toEqual([0, 0]);
  });

  it("opens and renames only your own projects", async () => {
    const [ann, ben] = [id(), id()];
    const projectId = await add(ann, [file("main.tex", "hello")]);
    expect((await call(ann, GET, projectId)).project.entries[0].content).toBe("hello");
    expect((await call(ben, GET, projectId)).status).toBe(404);
    expect((await call(ben, PATCH, projectId, { name: "Mine" })).status).toBe(404);
    expect((await call("", GET, projectId)).status).toBe(401);
    expect((await call(ann, PATCH, projectId, { name: "  " })).status).toBe(400);
    expect((await call(ann, PATCH, projectId, { name: " Thesis " })).status).toBe(200);
    const { project } = await call(ann, GET, projectId);
    expect([project.name, project.entries[0].content]).toEqual(["Thesis", "hello"]);
    expect((await cards(ben)).projects).toEqual([]);
    expect((await call(ann, DELETE, projectId)).status).toBe(200);
    expect((await call(ann, GET, projectId)).status).toBe(404);
  });
});
