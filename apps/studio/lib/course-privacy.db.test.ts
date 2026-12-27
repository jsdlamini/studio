// Runs the real SQL against Postgres (skipped without DATABASE_URL, like the
// migration tests): who can join a class, and who can touch a project.
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const emails = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/user-roles", () => ({
  getVerifiedEmail: async (id: string) => emails.get(id) ?? "",
  findUsersByEmails: async (wanted: string[]) => new Map([...emails].filter(([, e]) => wanted.includes(e)).map(([id, e]) => [e, id])),
}));

import { db, ensureMigrated } from "./db";
import { claimClassListPlaces, copyStudents, enrolInCourse, enrolListedAccounts, importClassList } from "./course-enrolment";
import { acceptGroupRequests, cancelGroupRequest, createGroupSet, declineGroupRequest, getGroupPolicy, getMyGroupRequest, joinGroup, listGroupRequests, requestGroup, setGroupPolicy, leaveCourseGroups, listGroups, setGroupOpen, switchGroup } from "./groups-store";
import { allows, getProjectAccess, grantProjectAccess } from "./project-access";

const enabled = Boolean(process.env.DATABASE_URL);
const id = () => randomUUID().slice(0, 12);

async function makeCourse(policy: "open" | "approve" | "list") {
  const course = await db.query(
    `INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', 'owner') RETURNING id`,
    [id()]
  );
  const cohort = await db.query(
    `INSERT INTO wiserfiles_cohorts (name, slug, course_id, created_by, join_policy) VALUES ('T', $1, $2, 'owner', $3)
     RETURNING id, course_id, join_policy`,
    [id(), course.rows[0].id, policy]
  );
  return cohort.rows[0] as { id: number; course_id: number; join_policy: string };
}

const status = async (cohortId: number, user: string) =>
  (await db.query(`SELECT status FROM wiserfiles_enrollments WHERE cohort_id = $1 AND user_id = $2`, [cohortId, user])).rows[0]?.status;

describe.skipIf(!enabled)("asking to join", () => {
  beforeAll(ensureMigrated, 60_000);

  it("waits for the lecturer, and asking twice changes nothing", async () => {
    const cohort = await makeCourse("approve");
    const user = id();
    expect(await enrolInCourse(user, cohort)).toMatchObject({ ok: true, pending: true });
    expect(await enrolInCourse(user, cohort)).toMatchObject({ ok: true, pending: true });
    expect(await status(cohort.id, user)).toBe("pending");
  });

  it("lets someone who was turned down fix it and ask again", async () => {
    const cohort = await makeCourse("approve");
    const user = id();
    await enrolInCourse(user, cohort);
    await db.query(`UPDATE wiserfiles_enrollments SET status = 'declined', decline_reason = 'Wrong number' WHERE user_id = $1`, [user]);
    expect(await enrolInCourse(user, cohort, "202077777")).toMatchObject({ ok: true, pending: true });
    const row = await db.query(`SELECT status, decline_reason, student_id FROM wiserfiles_enrollments WHERE user_id = $1`, [user]);
    expect(row.rows[0]).toEqual({ status: "pending", decline_reason: "", student_id: "202077777" });
  });

  it("lets students on the class list straight in", async () => {
    const cohort = await makeCourse("approve");
    await importClassList(cohort.id, [{ studentId: "202011111", email: "" }]);
    const user = id();
    await enrolInCourse(user, cohort);
    expect(await enrolInCourse(user, cohort, "202011111")).toMatchObject({ ok: true, pending: false });
    expect(await status(cohort.id, user)).toBe("active");
  });

  it("enrols listed students who already have an account at once, and only once", async () => {
    const cohort = await makeCourse("list");
    const user = id();
    emails.set(user, `${user}@example.com`);
    await importClassList(cohort.id, [{ studentId: "", email: `${user}@example.com` }]);
    expect(await enrolListedAccounts(cohort.id, [`${user}@example.com`])).toBe(1);
    expect(await enrolListedAccounts(cohort.id, [`${user}@example.com`])).toBe(0);
    expect(await status(cohort.id, user)).toBe("active");
  });

  it("copies active students to another course, but nobody who was removed", async () => {
    const from = await makeCourse("open");
    const to = await makeCourse("open");
    const [stays, removed] = [id(), id()];
    await enrolInCourse(stays, from);
    await enrolInCourse(removed, from);
    await db.query(`UPDATE wiserfiles_enrollments SET status = 'removed' WHERE user_id = $1`, [removed]);
    expect(await copyStudents(from.course_id, to.id)).toBe(1);
    expect(await status(to.id, stays)).toBe("active");
    expect(await status(to.id, removed)).toBeUndefined();
  });
});

describe.skipIf(!enabled)("practical groups", () => {
  beforeAll(ensureMigrated, 60_000);
  let n = 1000;
  const student = () => ({ name: "Thandi", surname: "Dlamini", programme: "IT", studentId: `S${id()}-${(n += 1)}` });
  const setUp = async (count: number, size: number) => {
    const { course_id: courseId } = await makeCourse("open");
    await createGroupSet(courseId, count, size);
    return { courseId, groups: await listGroups(null, courseId) };
  };

  it("makes named groups, and adding more carries on the names", async () => {
    const { courseId } = await setUp(2, 30);
    await createGroupSet(courseId, 1, 30);
    expect((await listGroups(null, courseId)).map((g) => g.name)).toEqual(["Group A", "Group B", "Group C"]);
  });

  it("never goes over the limit, even when everyone taps at once", async () => {
    const { courseId, groups } = await setUp(1, 3);
    const results = await Promise.all(Array.from({ length: 10 }, () => joinGroup(id(), groups[0].id, courseId, student())));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect((await listGroups(null, courseId))[0].members).toBe(3);
  });

  it("puts a student in one group only, even with two taps at once", async () => {
    const { courseId, groups } = await setUp(2, 5);
    const user = id();
    const me = student();
    const results = await Promise.all(groups.map((g) => joinGroup(user, g.id, courseId, me)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("stops two accounts sharing a number in one institution, not across institutions", async () => {
    const a = await setUp(1, 5);
    const b = await setUp(1, 5);
    const elsewhere = await setUp(1, 5);
    await db.query(`UPDATE wiserfiles_courses SET institution = 'Another college' WHERE id = $1`, [elsewhere.courseId]);
    const me = student();
    expect(await joinGroup(id(), a.groups[0].id, a.courseId, me)).toMatchObject({ ok: true });
    expect(await joinGroup(id(), b.groups[0].id, b.courseId, me)).toMatchObject({ ok: false });
    expect(await joinGroup(id(), elsewhere.groups[0].id, elsewhere.courseId, me)).toMatchObject({ ok: true });
  });

  it("lets a student be in one group in each of their courses", async () => {
    const first = await setUp(1, 5);
    const second = await setUp(1, 5);
    const user = id();
    const me = student();
    expect(await joinGroup(user, first.groups[0].id, first.courseId, me)).toMatchObject({ ok: true });
    expect(await joinGroup(user, second.groups[0].id, second.courseId, me)).toMatchObject({ ok: true });
  });

  it("asks the lecturer first, unless the course says otherwise", async () => {
    const { courseId } = await setUp(1, 5);
    expect(await getGroupPolicy(courseId)).toBe("approve");
    await setGroupPolicy(courseId, "open");
    expect(await getGroupPolicy(courseId)).toBe("open");
  });

  it("holds one request, which the student can change or take back", async () => {
    const { courseId, groups: [a, b] } = await setUp(2, 5);
    const user = id();
    expect(await requestGroup(user, a.id, courseId, student())).toEqual({ ok: true });
    expect(await requestGroup(user, b.id, courseId, student())).toEqual({ ok: true });
    expect((await listGroupRequests(courseId)).map((r) => r.groupId)).toEqual([b.id]);
    expect((await listGroups(user, courseId)).some((g) => g.joined)).toBe(false);
    await cancelGroupRequest(user, courseId);
    expect(await getMyGroupRequest(user, courseId)).toBeNull();
  });

  it("accepts everyone together, in order, and never over the limit", async () => {
    const { courseId, groups: [a] } = await setUp(1, 2);
    const users = [id(), id(), id()];
    for (const u of users) await requestGroup(u, a.id, courseId, student());
    const waiting = await listGroupRequests(courseId);
    expect(waiting.map((r) => r.check === "")).toEqual([true, true, false]);
    const result = await acceptGroupRequests(courseId);
    expect(result).toMatchObject({ accepted: 2, failed: [{ error: expect.stringContaining("full") }] });
    expect((await listGroupRequests(courseId)).map((r) => r.userId)).toEqual([users[2]]);
    expect(await requestGroup(id(), a.id, courseId, student())).toMatchObject({ ok: false });
  });

  it("keeps the old place until a move is accepted, and tells the student why not", async () => {
    const { courseId, groups: [a, b] } = await setUp(2, 5);
    const user = id();
    const nobody = { name: "", surname: "", programme: "", studentId: "" };
    await joinGroup(user, a.id, courseId, student());
    const joined = async () => (await listGroups(user, courseId)).filter((g) => g.joined).map((g) => g.id);
    await requestGroup(user, b.id, courseId, nobody);
    expect(await joined()).toEqual([a.id]);
    expect((await listGroupRequests(courseId))[0].fromName).toBe(a.name);
    expect(await declineGroupRequest(courseId, user, "Stay there")).toBe(true);
    expect(await declineGroupRequest(courseId, user, "Again")).toBe(false);
    expect(await getMyGroupRequest(user, courseId)).toMatchObject({ status: "declined", reason: "Stay there" });
    expect(await acceptGroupRequests(courseId, [user])).toMatchObject({ accepted: 0 });
    await requestGroup(user, b.id, courseId, nobody);
    expect(await acceptGroupRequests(courseId, [user])).toMatchObject({ accepted: 1 });
    expect(await joined()).toEqual([b.id]);
    expect(await getMyGroupRequest(user, courseId)).toBeNull();
  });

  it("lets the waiting in when the lecturer opens the groups, and forgets leavers", async () => {
    const { courseId, groups: [a] } = await setUp(1, 5);
    const [stays, leaves] = [id(), id()];
    await requestGroup(stays, a.id, courseId, student());
    await requestGroup(leaves, a.id, courseId, student());
    await leaveCourseGroups(leaves, courseId);
    expect(await setGroupPolicy(courseId, "open")).toEqual({ accepted: 1, failed: [] });
  });

  it("switches only into a group that is open and has space", async () => {
    const { courseId, groups: [a, b, c] } = await setUp(3, 1);
    const user = id();
    await joinGroup(user, a.id, courseId, student());
    await joinGroup(id(), b.id, courseId, student());
    expect(await switchGroup(user, a.id, b.id, courseId)).toMatchObject({ ok: false, error: expect.stringContaining("full") });
    await setGroupOpen(c.id, false);
    expect(await switchGroup(user, a.id, c.id, courseId)).toMatchObject({ ok: false, error: expect.stringContaining("closed") });
    await setGroupOpen(c.id, true);
    expect(await switchGroup(user, a.id, c.id, courseId)).toEqual({ ok: true });
    const now = await listGroups(user, courseId);
    expect(now.filter((g) => g.joined).map((g) => g.id)).toEqual([c.id]);
    expect(now.find((g) => g.id === a.id)?.members).toBe(0);
  });

  it("keeps newcomers out of a closed group", async () => {
    const { courseId, groups } = await setUp(1, 5);
    await setGroupOpen(groups[0].id, false);
    expect(await joinGroup(id(), groups[0].id, courseId, student())).toMatchObject({ ok: false });
  });

  it("carries marks along on a switch, and lets two students swap without getting stuck", async () => {
    const { courseId, groups: [a, b] } = await setUp(2, 2);
    const [u1, u2] = [id(), id()];
    const s1 = student();
    await joinGroup(u1, a.id, courseId, s1);
    await joinGroup(u2, b.id, courseId, student());
    const session = await db.query(`INSERT INTO wiserfiles_group_sessions (group_id, kind, title, max_marks, sort_order) VALUES ($1, 'practical', 'P1', 10, 0) RETURNING id`, [a.id]);
    await db.query(`INSERT INTO wiserfiles_assessment_marks (session_id, student_id, score) VALUES ($1, $2, 7)`, [session.rows[0].id, s1.studentId]);
    const swapped = await Promise.all([switchGroup(u1, a.id, b.id, courseId), switchGroup(u2, b.id, a.id, courseId)]);
    expect(swapped).toEqual([{ ok: true }, { ok: true }]);
    const moved = await db.query(
      `SELECT m.score FROM wiserfiles_assessment_marks m JOIN wiserfiles_group_sessions s ON s.id = m.session_id WHERE s.group_id = $1 AND m.student_id = $2`,
      [b.id, s1.studentId]
    );
    expect(Number(moved.rows[0].score)).toBe(7);
  });

  it("frees the seat when a student leaves the course", async () => {
    const { courseId, groups } = await setUp(1, 1);
    const user = id();
    await joinGroup(user, groups[0].id, courseId, student());
    await leaveCourseGroups(user, courseId);
    expect((await listGroups(null, courseId))[0].members).toBe(0);
  });
});

describe.skipIf(!enabled)("joining a course", () => {
  beforeAll(ensureMigrated, 60_000);

  it("lets anyone with an open link in, once", async () => {
    const cohort = await makeCourse("open");
    const user = id();
    expect(await enrolInCourse(user, cohort)).toMatchObject({ ok: true, alreadyMember: false });
    expect(await enrolInCourse(user, cohort)).toMatchObject({ ok: true, alreadyMember: true });
  });

  it("keeps strangers out of a class-list course and lets each number in once", async () => {
    const cohort = await makeCourse("list");
    expect(await importClassList(cohort.id, [{ studentId: "202012345", email: "" }])).toBe(1);
    expect(await enrolInCourse(id(), cohort)).toMatchObject({ ok: false, needsStudentId: true });
    expect(await enrolInCourse(id(), cohort, "999999999")).toMatchObject({ ok: false });
    expect(await enrolInCourse(id(), cohort, "202012345")).toMatchObject({ ok: true });
    expect(await enrolInCourse(id(), cohort, "202012345")).toMatchObject({ ok: false });
  });

  it("does not let someone use a number that the list ties to another email", async () => {
    const cohort = await makeCourse("list");
    await importClassList(cohort.id, [{ studentId: "202054321", email: "real@example.com" }]);
    expect(await enrolInCourse(id(), cohort, "202054321")).toMatchObject({ ok: false });
    const real = id();
    emails.set(real, "real@example.com");
    expect(await enrolInCourse(real, cohort)).toMatchObject({ ok: true });
  });

  it("enrols listed emails at sign-in, without a link", async () => {
    const cohort = await makeCourse("list");
    const user = id();
    const email = `${user}@example.com`;
    emails.set(user, email);
    await importClassList(cohort.id, [{ studentId: "", email }]);
    expect(await claimClassListPlaces(user)).toBe(1);
    expect(await claimClassListPlaces(user)).toBe(0);
    expect(await enrolInCourse(user, cohort)).toMatchObject({ ok: true, alreadyMember: true });
  });

  it("does not let a removed student back in with the link", async () => {
    const cohort = await makeCourse("open");
    const user = id();
    await enrolInCourse(user, cohort);
    await db.query(`UPDATE wiserfiles_enrollments SET status = 'removed' WHERE cohort_id = $1 AND user_id = $2`, [cohort.id, user]);
    expect(await enrolInCourse(user, cohort)).toMatchObject({ ok: false, status: 403 });
  });
});

describe.skipIf(!enabled)("project access", () => {
  beforeAll(ensureMigrated, 60_000);

  it("gives a new project to its creator and nobody else", async () => {
    const project = randomUUID();
    expect(await getProjectAccess("ann", project)).toBe("owner");
    expect(await getProjectAccess("ben", project)).toBeNull();
  });

  it("does not hand over a saved project to someone who learns its id", async () => {
    const project = randomUUID();
    await db.query(
      `INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path) VALUES ('ann', $1, 'P', '[]', 'main.tex')`,
      [project]
    );
    expect(await getProjectAccess("ben", project)).toBeNull();
    expect(await getProjectAccess("ann", project)).toBe("owner");
  });

  it("follows the level on a share link and never lowers it", async () => {
    const project = randomUUID();
    await getProjectAccess("ann", project);
    await grantProjectAccess("ben", project, "read");
    expect(allows(await getProjectAccess("ben", project), "write")).toBe(false);
    await grantProjectAccess("ben", project, "write");
    await grantProjectAccess("ben", project, "read");
    expect(allows(await getProjectAccess("ben", project), "write")).toBe(true);
    await grantProjectAccess("ann", project, "read");
    expect(await getProjectAccess("ann", project)).toBe("owner");
  });
});
