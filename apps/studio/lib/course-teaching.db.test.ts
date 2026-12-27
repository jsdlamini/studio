// The course tools against real Postgres and a real folder (skipped without
// DATABASE_URL): who sees what, and what a student must never receive.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.hoisted(() => { process.env.PROJECT_ASSETS_DIR = `${process.env.TMPDIR || "/tmp"}/studio-course-files-test`; });
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));
vi.mock("@/lib/user-roles", async () => {
  const { db } = await import("./db");
  return {
    isCourseTeacher: async (user: string, course: number) => (await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 AND owner_id = $2`, [course, user])).rows.length > 0,
    getEmailsForUsers: async (ids: string[]) => new Map(ids.map((i) => [i, { email: `${i}@example.com`, name: `Name of ${i}` }])),
  };
});

import { GET as listNotes, POST as notes } from "@/app/api/courses/materials/route";
import { GET as getFile, POST as sendFile } from "@/app/api/courses/materials/file/route";
import { GET as listTools, POST as tools } from "@/app/api/courses/teaching/route";
import { db, ensureMigrated } from "./db";

const id = () => randomUUID().slice(0, 12);
const QUIZ = "Read.\n\n```quiz\nHow many?\n- 2\n- [x] 3\n```";

async function course(owner: string, students: string[] = []) {
  const c = Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', $2) RETURNING id`, [id(), owner])).rows[0].id);
  const cohort = (await db.query(`INSERT INTO wiserfiles_cohorts (name, slug, course_id, created_by) VALUES ('T', $1, $2, $3) RETURNING id`, [id(), c, owner])).rows[0].id;
  for (const s of students) await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status) VALUES ($1, $2, 'student', 'active')`, [s, cohort]);
  return c;
}
type Handler = (request: Request) => Promise<Response>;
async function call(user: string, handler: Handler, body: Record<string, unknown> | FormData | string) {
  session.userId = user;
  const res = await handler(typeof body === "string" ? new Request(`http://x/api?${body}`) : new Request("http://x/api", { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) }));
  return { status: res.status, json: await res.clone().json().catch(() => null), res };
}

describe.skipIf(!process.env.DATABASE_URL)("course tools", () => {
  beforeAll(ensureMigrated, 60_000);

  it("keeps outsiders out of everything, and students out of the lecturer's side", async () => {
    const [owner, student, outsider] = [id(), id(), id()];
    const courseId = await course(owner, [student]);
    for (const [handler, body] of [[listNotes, `courseId=${courseId}`], [listTools, `courseId=${courseId}`], [tools, { courseId, action: "ask", body: "hi" }], [notes, { courseId, action: "create", title: "x" }]] as [Handler, string | Record<string, unknown>][]) {
      expect((await call(outsider, handler, body)).status).toBe(403);
      expect((await call("", handler, body)).status).toBe(401);
    }
    for (const action of ["add-notice", "delete-notice", "save-session", "delete-session", "answer"]) expect((await call(student, tools, { courseId, action, body: "x", answer: "x" })).status).toBe(403);
    for (const action of ["create", "update", "delete", "set-draft", "copy-from"]) expect((await call(student, notes, { courseId, action, title: "x", body: "x" })).status).toBe(403);
  });

  it("hides drafts, and the right answer until the student has answered", async () => {
    const [owner, student] = [id(), id()];
    const courseId = await course(owner, [student]);
    const noteId = (await call(owner, notes, { courseId, action: "create", kind: "note", title: "Loops", topic: "Week 1", body: QUIZ, isDraft: true })).json.id;
    const seen = async () => (await call(student, listNotes, `courseId=${courseId}`)).json.materials;
    expect(await seen()).toEqual([]);
    expect((await call(student, tools, { courseId, action: "answer-quiz", id: noteId, index: 0, choice: 1 })).status).toBe(409);
    await call(owner, notes, { courseId, action: "set-draft", materialId: noteId, isDraft: false });
    expect(JSON.stringify(await seen())).not.toContain("[x]");
    expect((await seen())[0].quizzes).toEqual([{ chosen: null, counts: null }]);
    expect((await call(student, tools, { courseId, action: "answer-quiz", id: noteId, index: 0, choice: 0 })).json).toEqual({ correct: 1, chosen: 0 });
    // The first answer stands, even after seeing the right one.
    expect((await call(student, tools, { courseId, action: "answer-quiz", id: noteId, index: 0, choice: 1 })).json).toEqual({ correct: 1, chosen: 0 });
    expect((await seen())[0].body).toContain("[x]");
    expect((await call(owner, listNotes, `courseId=${courseId}`)).json.materials[0].quizzes[0].counts).toEqual([1, 0]);
  });

  it("refuses broken quick checks and unsafe links", async () => {
    const owner = id();
    const courseId = await course(owner);
    expect((await call(owner, notes, { courseId, action: "create", kind: "note", title: "x", body: "```quiz\nQ?\n- a\n- b\n```" })).json.error).toContain("[x]");
    expect((await call(owner, notes, { courseId, action: "create", kind: "link", title: "x", body: "javascript:alert(1)" })).status).toBe(400);
    expect((await call(owner, tools, { courseId, action: "save-session", link: "javascript:alert(1)", startsAt: new Date().toISOString() })).status).toBe(400);
  });

  it("shares files with members only, as downloads unless they are safe to show", async () => {
    const [owner, student, outsider] = [id(), id(), id()];
    const courseId = await course(owner, [student]);
    const send = (name: string, user = owner, extra: Record<string, string> = {}) => {
      const form = new FormData();
      form.set("courseId", String(courseId));
      form.set("file", new File(["hello"], name));
      for (const [k, v] of Object.entries(extra)) form.set(k, v);
      return call(user, sendFile, form);
    };
    expect((await send("page.html")).status).toBe(400);
    expect((await send("a.pdf", student)).status).toBe(403);
    const pdf = (await send("../../Notes é.pdf")).json.id;
    const code = (await send("loops.py")).json.id;
    const hidden = (await send("exam.pdf", owner, { isDraft: "true" })).json.id;
    const got = await call(student, getFile, `id=${pdf}`);
    expect(await got.res.text()).toBe("hello");
    expect(got.res.headers.get("content-disposition")).toMatch(/^inline/);
    expect((await call(student, getFile, `id=${code}`)).res.headers.get("content-disposition")).toMatch(/^attachment/);
    expect((await call(student, getFile, `id=${hidden}`)).status).toBe(404);
    expect((await call(outsider, getFile, `id=${pdf}`)).status).toBe(404);

    const next = await course(owner);
    expect((await call(owner, notes, { courseId: next, action: "copy-from", fromCourseId: courseId })).json).toEqual({ copied: 3 });
    const copies = (await call(owner, listNotes, `courseId=${next}`)).json.materials;
    expect(copies.every((m: { isDraft: boolean }) => m.isDraft)).toBe(true);
    expect(await (await call(owner, getFile, `id=${copies[0].id}`)).res.text()).toBe("hello");
    expect((await call(student, notes, { courseId: next, action: "copy-from", fromCourseId: courseId })).status).toBe(403);
    await call(owner, notes, { courseId, action: "delete", materialId: pdf });
    expect((await call(owner, getFile, `id=${pdf}`)).status).toBe(404);
  });

  it("shows classmates a question without a name, and the lecturer who asked", async () => {
    const [owner, asker, classmate] = [id(), id(), id()];
    const courseId = await course(owner, [asker, classmate]);
    await call(asker, tools, { courseId, action: "ask", body: "Why does it stop?", code: "print(1)" });
    const other = (await call(classmate, listTools, `courseId=${courseId}`)).json.questions[0];
    expect(other).toMatchObject({ body: "Why does it stop?", asker: "", mine: false });
    expect(JSON.stringify(other)).not.toContain(asker);
    expect((await call(owner, listTools, `courseId=${courseId}`)).json.questions[0].asker).toBe(`Name of ${asker}`);
    expect((await call(classmate, tools, { courseId, action: "delete-question", id: other.id })).status).toBe(404);
    await call(owner, tools, { courseId, action: "answer", id: other.id, answer: "The loop ended." });
    expect((await call(classmate, listTools, `courseId=${courseId}`)).json.questions[0].answer).toBe("The loop ended.");
  });

  it("lists online classes for members, on the course and on the front page", async () => {
    const [owner, student, outsider] = [id(), id(), id()];
    const courseId = await course(owner, [student]);
    await call(owner, tools, { courseId, action: "save-session", link: "meet.google.com/abc", startsAt: "2030-01-07T08:00:00Z", minutes: 90, weekly: true, until: "2030-03-01T00:00:00Z" });
    const mine = (await call(student, listTools, "")).json.sessions;
    expect(mine).toMatchObject([{ courseId, link: "https://meet.google.com/abc", minutes: 90, weekly: true, title: "Online class" }]);
    expect((await call(owner, listTools, "")).json.sessions).toHaveLength(1);
    expect((await call(outsider, listTools, "")).json.sessions).toEqual([]);
  });
});

