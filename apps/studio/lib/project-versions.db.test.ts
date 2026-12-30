// Earlier versions, the full project list and the shared change stream,
// against real Postgres (skipped without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));

import { POST as sync } from "@/app/api/collab-sync/route";
import { GET as stream } from "@/app/api/collab-stream/route";
import { GET as list, POST as save } from "@/app/api/research-projects/route";
import { DELETE, GET, POST } from "@/app/api/research-projects/[id]/versions/route";
import { db, ensureMigrated, MIGRATIONS } from "./db";
import { KEEP_RECENT, MAX_NAMED } from "./project-versions";
import { deleteResearchProjectForUser } from "./research-project-store";

const id = () => randomUUID().slice(0, 12);
async function write(user: string, project: string, text: string) {
  session.userId = user;
  const body = { id: project, name: "P", entries: [{ path: "main.tex", kind: "file", content: text }], selectedPath: "main.tex", lastCompileAt: "x", updatedAt: new Date().toISOString() };
  expect((await save(new Request("http://x/", { method: "POST", body: JSON.stringify(body) }))).status).toBe(200);
}
async function call(user: string, project: string, handler: typeof GET, { query = "", body }: { query?: string; body?: object } = {}) {
  session.userId = user;
  const res = await handler(new Request(`http://x/${query}`, body ? { method: "POST", body: JSON.stringify(body) } : {}), { params: Promise.resolve({ id: project }) });
  return { status: res.status, ...(await res.json()) };
}
/** Makes what was kept look older, as if time had passed. */
const pass = (project: string, minutes: number) =>
  db.query(`UPDATE wiserfiles_project_versions SET created_at = created_at - $2 * INTERVAL '1 minute', saved_at = saved_at - $2 * INTERVAL '1 minute' WHERE project_id = $1`, [project, minutes]);
const text = async (user: string, project: string, version: number) => (await call(user, project, GET, { query: `?version=${version}` })).entries[0].content;

describe.skipIf(!process.env.DATABASE_URL)("project versions", () => {
  beforeAll(ensureMigrated, 60_000);

  it("keeps one about every ten minutes, not one for every save", async () => {
    const [u, p] = [id(), id()];
    for (const t of ["one", "two", "three"]) await write(u, p, t);
    expect((await call(u, p, GET)).versions).toHaveLength(1);
    await pass(p, 11);
    await write(u, p, "four");
    const { versions } = await call(u, p, GET);
    expect(versions).toHaveLength(2);
    expect(await text(u, p, versions[0].id)).toBe("three");
    expect(await text(u, p, versions[1].id)).toBe("one");
  });

  it("always keeps the text before a save that drops much of it", async () => {
    const [u, p] = [id(), id()];
    await write(u, p, "start");
    await write(u, p, "a long paper ".repeat(100));
    await write(u, p, "");
    const { versions } = await call(u, p, GET);
    expect(await text(u, p, versions[0].id)).toContain("a long paper");
  });

  it("thins out old ones by day but never a named one", async () => {
    const [u, p] = [id(), id()];
    await write(u, p, "start");
    await call(u, p, POST, { body: { name: "  Sent to supervisor " } });
    for (let i = 0; i < KEEP_RECENT + 20; i += 1) { await pass(p, 60); await write(u, p, `text ${i}`); }
    const { versions } = await call(u, p, GET);
    const own = versions.filter((v: { name: string }) => !v.name);
    expect(own.length).toBeGreaterThanOrEqual(KEEP_RECENT);
    expect(own.length).toBeLessThan(KEEP_RECENT + 5);
    expect(versions.filter((v: { name: string }) => v.name)).toEqual([expect.objectContaining({ name: "Sent to supervisor", fileCount: 1 })]);
  });

  it("keeps what is there before going back, however recent the last one is", async () => {
    const [u, p] = [id(), id()];
    await write(u, p, "old");
    await write(u, p, "new");
    await call(u, p, POST, { body: { keep: true } });
    const { versions } = await call(u, p, GET);
    expect(await text(u, p, versions[0].id)).toBe("new");
  });

  it("limits named versions, and lets them be deleted", async () => {
    const [u, p] = [id(), id()];
    await write(u, p, "x");
    expect((await call(u, p, POST, { body: { name: " " } })).status).toBe(400);
    for (let i = 0; i < MAX_NAMED; i += 1) await call(u, p, POST, { body: { name: `v${i}` } });
    const full = await call(u, p, POST, { body: { name: "one more" } });
    expect(full.status).toBe(409);
    const { versions } = await call(u, p, GET);
    expect((await call(u, p, DELETE, { query: `?version=${versions[0].id}` })).versions).toHaveLength(MAX_NAMED - 1);
  });

  it("never shows, names or deletes another person's versions", async () => {
    const [u, p, other] = [id(), id(), id()];
    await write(u, p, "a"); await write(u, p, "b");
    const version = (await call(u, p, GET)).versions[0].id;
    expect((await call(other, p, GET)).versions).toEqual([]);
    expect((await call(other, p, GET, { query: `?version=${version}` })).status).toBe(404);
    expect((await call(other, p, DELETE, { query: `?version=${version}` })).status).toBe(404);
    expect((await call(other, p, POST, { body: { name: "mine" } })).status).toBe(404);
    expect((await call("", p, GET)).status).toBe(401);
    expect((await call(u, p, GET)).versions).toHaveLength(1);
  });

  it("goes with the project, and brings over the one version kept before", async () => {
    const [u, p] = [id(), id()];
    await write(u, p, "now");
    await db.query(`UPDATE wiserfiles_research_projects SET revisions = $2::jsonb WHERE id = $1`, [p, JSON.stringify([{ entries: [{ path: "main.tex", kind: "file", content: "before" }], selectedPath: "main.tex", updatedAt: "bad date" }])]);
    for (const sql of [...MIGRATIONS, ...MIGRATIONS]) await db.query(sql);
    const { versions } = await call(u, p, GET);
    expect(versions).toHaveLength(1);
    expect(await text(u, p, versions[0].id)).toBe("before");
    await deleteResearchProjectForUser(u, p);
    expect((await db.query(`SELECT 1 FROM wiserfiles_project_versions WHERE project_id = $1`, [p])).rows).toHaveLength(0);
  }, 30_000);

  it("lists every project, not only the newest twenty", async () => {
    const u = id();
    for (let i = 0; i < 25; i += 1) await write(u, id(), "x");
    session.userId = u;
    expect((await (await list(new Request("http://x/?view=list"))).json()).projects).toHaveLength(25);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("many open projects", () => {
  beforeAll(ensureMigrated, 60_000);

  it("leaves the database free, and tells only the right people about a change", async () => {
    const [u, p] = [id(), id()];
    await write(u, p, "x");
    const open = async (user: string, project: string) => {
      session.userId = user;
      const stop = new AbortController();
      const res = await stream(new Request(`http://x/?projectId=${project}`, { signal: stop.signal }));
      expect(res.status).toBe(200);
      return { stop, reader: res.body!.getReader() };
    };
    const mine = await open(u, p);
    const others = [];
    for (let i = 0; i < 60; i += 1) others.push(await open(id(), id()));
    const started = Date.now();
    await db.query("SELECT 1");
    expect(Date.now() - started).toBeLessThan(1000);

    let othersHeard = 0;
    for (const o of others) void o.reader.read().then((r) => { if (!r.done) othersHeard += 1; });
    const heard = mine.reader.read();
    // The listening connection may still be opening: save until it is heard.
    let done = false;
    void heard.then(() => { done = true; });
    session.userId = u;
    for (let revision = 0; !done && revision < 50; revision += 1) {
      await sync(new Request("http://x/", { method: "POST", body: JSON.stringify({ projectId: p, filePath: "main.tex", content: `v${revision}`, baseRevision: revision }) }));
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(new TextDecoder().decode((await heard).value)).toMatch(/^data: \{"filePath":"main.tex","revision":\d+\}/);
    expect(othersHeard).toBe(0);
    [mine, ...others].forEach((o) => o.stop.abort());
    const end = async (): Promise<boolean> => { const r = await mine.reader.read(); return r.done || end(); };
    expect(await end()).toBe(true);
  }, 30_000);

  it("listens again after the database drops the connection", async () => {
    const { onProjectChange, announceChange } = await import("./collab-bus");
    const p = id();
    const heard: unknown[] = [];
    const leave = onProjectChange(p, (c) => heard.push(c));
    await vi.waitFor(async () => { await announceChange(p, { revision: 1 }); await new Promise((r) => setTimeout(r, 30)); expect(heard.length).toBeGreaterThan(0); }, 5000);
    await db.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'LISTEN%' AND datname = current_database()`);
    // After it reconnects it says "look again", with no details.
    await vi.waitFor(() => expect(heard).toContainEqual({}), 10_000);
    heard.length = 0;
    await announceChange(p, { revision: 2 });
    await vi.waitFor(() => expect(heard).toContainEqual({ revision: 2 }), 3000);
    leave();
  }, 30_000);
});
