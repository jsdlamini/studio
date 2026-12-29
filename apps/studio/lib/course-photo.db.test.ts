// A course's own photo against real Postgres and a real folder (skipped
// without DATABASE_URL): who may see it, who may change it, and what is kept.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.hoisted(() => { process.env.PROJECT_ASSETS_DIR = `${process.env.TMPDIR || "/tmp"}/studio-course-photo-test`; });
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));
vi.mock("@/lib/user-roles", async () => {
  const { db } = await import("./db");
  return {
    getUserRole: async () => "user",
    isLecturerOrAdmin: async () => true,
    isCourseTeacher: async (user: string, course: number) => (await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 AND owner_id = $2`, [course, user])).rows.length > 0,
    getEmailsForUsers: async () => new Map(),
  };
});

import { GET as listCourses, POST as courses } from "@/app/api/courses/route";
import { DELETE, GET, POST } from "@/app/api/courses/photo/route";
import { copyCoursePhoto, MAX_PHOTO_BYTES } from "./course-photo";
import { db, ensureMigrated } from "./db";

const id = () => randomUUID().slice(0, 12);
const jpeg = (...rest: number[]) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...rest]);

async function course(owner: string, student?: string) {
  session.userId = owner;
  const made = await (await courses(new Request("http://x/api/courses", { method: "POST", body: JSON.stringify({ action: "create", code: id(), title: "T" }) }))).json();
  if (student) await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status) VALUES ($1, $2, 'student', 'active')`, [student, made.cohort.id]);
  return Number(made.course.id);
}
async function call(user: string, method: "GET" | "POST" | "DELETE", courseId: number, body?: Uint8Array) {
  session.userId = user;
  return { GET, POST, DELETE }[method](new Request(`http://x/api/courses/photo?courseId=${courseId}`, { method, body: body as BodyInit | undefined }));
}
async function photoOf(user: string, courseId: number): Promise<string | null> {
  session.userId = user;
  const { courses: list } = await (await listCourses(new Request("http://x/api/courses"))).json();
  return list.find((c: { id: number }) => c.id === courseId).photo;
}

describe.skipIf(!process.env.DATABASE_URL)("course photo", () => {
  beforeAll(ensureMigrated, 60_000);

  it("is added, changed and removed by the teacher, and seen by the class", async () => {
    const [owner, student] = [id(), id()];
    const c = await course(owner, student);
    expect(await photoOf(owner, c)).toBeNull();
    expect((await call(student, "GET", c)).status).toBe(404);

    expect((await call(owner, "POST", c, jpeg(1))).status).toBe(200);
    const first = await photoOf(student, c);
    expect(first).toContain(`courseId=${c}&v=`);
    const seen = await call(student, "GET", c);
    expect(seen.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await seen.arrayBuffer())).toEqual(jpeg(1));

    await new Promise((r) => setTimeout(r, 5));
    await call(owner, "POST", c, jpeg(2));
    expect(await photoOf(student, c)).not.toBe(first);
    expect(new Uint8Array(await (await call(owner, "GET", c)).arrayBuffer())).toEqual(jpeg(2));

    expect((await call(owner, "DELETE", c)).status).toBe(200);
    expect(await photoOf(student, c)).toBeNull();
    expect((await call(owner, "GET", c)).status).toBe(404);
  });

  it("cannot be changed by students or seen by outsiders", async () => {
    const [owner, student, outsider] = [id(), id(), id()];
    const c = await course(owner, student);
    await call(owner, "POST", c, jpeg(1));
    for (const user of [student, outsider]) {
      expect((await call(user, "POST", c, jpeg(9))).status).toBe(403);
      expect((await call(user, "DELETE", c)).status).toBe(403);
    }
    for (const method of ["GET", "POST", "DELETE"] as const) expect((await call("", method, c)).status).toBe(401);
    expect((await call(outsider, "GET", c)).status).toBe(404);
    expect(new Uint8Array(await (await call(owner, "GET", c)).arrayBuffer())).toEqual(jpeg(1));
  });

  it("refuses anything but a JPEG of a sensible size, and keeps the photo it had", async () => {
    const owner = id();
    const c = await course(owner);
    await call(owner, "POST", c, jpeg(1));
    expect((await call(owner, "POST", c, new TextEncoder().encode("<svg onload=alert(1)>"))).status).toBe(400);
    expect((await call(owner, "POST", c, new Uint8Array())).status).toBe(400);
    const large = new Uint8Array(MAX_PHOTO_BYTES + 1);
    large.set(jpeg());
    expect((await call(owner, "POST", c, large)).status).toBe(413);
    expect(new Uint8Array(await (await call(owner, "GET", c)).arrayBuffer())).toEqual(jpeg(1));
  });

  it("can be copied to another course, which then has its own", async () => {
    const owner = id();
    const [from, to, bare] = [await course(owner), await course(owner), await course(owner)];
    await call(owner, "POST", from, jpeg(1));
    expect(await copyCoursePhoto(from, to)).toBe(true);
    await call(owner, "DELETE", from);
    expect(new Uint8Array(await (await call(owner, "GET", to)).arrayBuffer())).toEqual(jpeg(1));
    expect(await photoOf(owner, to)).toContain(`courseId=${to}&`);
    expect(await copyCoursePhoto(bare, to)).toBe(false);
    expect(await photoOf(owner, bare)).toBeNull();
  });
});
