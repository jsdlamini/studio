import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { db, ensureMigrated, inTransaction, ASSISTANT_GROUP_STAFF_BACKFILL } from "@/lib/db";
import { STUDY_GROUPS, checkStudentDetails, hasFixedStudentRules, nextGroupNames } from "@/lib/groups";

export type GroupView = {
  id: string;
  name: string;
  schedule: string;
  capacity: number;
  sessionCount: number;
  testCount: number;
  examCount: number;
  members: number;
  joined: boolean;
  courseId: number | null;
  isOpen: boolean;
};

export type GroupMember = {
  name: string;
  surname: string;
  programme: string;
  studentId: string;
  joinedAt: string;
};

export type JoinDetails = {
  name: string;
  surname: string;
  programme: string;
  studentId: string;
};

async function ensureGroupsSeeded(): Promise<void> {
  await ensureMigrated();
  // The six seeded groups belong to the CSC111 course. Resolve by code (not a
  // hard-coded id) so the seed is stable across environments.
  const course = await db.query(
    `SELECT id FROM wiserfiles_courses WHERE code = 'CSC111' AND institution = 'UNESWA' ORDER BY id LIMIT 1`
  );
  const courseId = course.rows[0]?.id ?? null;
  if (courseId == null) return;
  // Only once. Otherwise a group that a lecturer deleted would come back.
  const seeded = await db.query(
    `INSERT INTO wiserfiles_settings (key, value) VALUES ('practical_groups_seeded', 'yes') ON CONFLICT (key) DO NOTHING RETURNING key`
  );
  if (!seeded.rows.length) return;
  const existing = await db.query(`SELECT 1 FROM wiserfiles_groups WHERE course_id = $1 LIMIT 1`, [courseId]);
  if (existing.rows.length) return;
  for (let i = 0; i < STUDY_GROUPS.length; i++) {
    const g = STUDY_GROUPS[i];
    await db.query(
      `INSERT INTO wiserfiles_groups (id, name, schedule, capacity, session_count, test_count, exam_count, sort_order, course_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO NOTHING`,
      [g.id, g.name, g.schedule, g.capacity, g.sessionCount, g.testCount, g.examCount, i, courseId]
    );
  }
}

// Assign every assistant enrolled in a course cohort to every group in that
// course. Idempotent; re-runnable on every seed.
export async function ensureAssistantGroupStaffBackfill(): Promise<void> {
  await ensureMigrated();
  await db.query(ASSISTANT_GROUP_STAFF_BACKFILL);
}

// List a course's practical groups (or every group when courseId is null, used
// only as a compatibility fallback). `joined` is scoped to the caller.
export async function listGroups(userId: string | null, courseId: number | null = null): Promise<GroupView[]> {
  await ensureGroupsSeeded();
  await ensureAssistantGroupStaffBackfill();
  const groups = await db.query(
    `SELECT id, name, schedule, capacity, session_count, test_count, exam_count, course_id, is_open
     FROM wiserfiles_groups
     ${courseId != null ? "WHERE course_id = $1" : ""}
     ORDER BY sort_order ASC, id ASC`,
    courseId != null ? [courseId] : []
  );
  const counts = await db.query(
    `SELECT group_id, COUNT(*)::int AS n FROM wiserfiles_group_members GROUP BY group_id`
  );
  const countMap = new Map<string, number>(counts.rows.map((r) => [r.group_id, r.n]));

  let mine = new Set<string>();
  if (userId) {
    const r = await db.query(`SELECT group_id FROM wiserfiles_group_members WHERE user_id = $1`, [userId]);
    mine = new Set(r.rows.map((x) => x.group_id));
  }

  return groups.rows.map((g) => ({
    id: g.id as string,
    name: g.name as string,
    schedule: g.schedule as string,
    capacity: g.capacity as number,
    sessionCount: g.session_count as number,
    testCount: g.test_count as number,
    examCount: g.exam_count as number,
    members: countMap.get(g.id) ?? 0,
    joined: mine.has(g.id),
    courseId: g.course_id == null ? null : Number(g.course_id),
    isOpen: g.is_open !== false,
  }));
}

/** What we already know about a student, so they never type it twice. */
export async function knownStudentDetails(userId: string): Promise<JoinDetails> {
  await ensureMigrated();
  const member = await db.query(
    `SELECT name, surname, programme, student_id FROM wiserfiles_group_members WHERE user_id = $1 ORDER BY joined_at DESC LIMIT 1`,
    [userId]
  );
  const m = member.rows[0];
  if (m) return { name: m.name, surname: m.surname, programme: m.programme, studentId: m.student_id };
  const enrolled = await db.query(
    `SELECT student_id FROM wiserfiles_enrollments WHERE user_id = $1 AND status = 'active' AND COALESCE(student_id, '') <> '' ORDER BY joined_at DESC LIMIT 1`,
    [userId]
  );
  return { name: "", surname: "", programme: "", studentId: enrolled.rows[0]?.student_id ?? "" };
}

/** Whether a course's institution has the fixed UNESWA student rules. */
async function courseHasFixedRules(courseId: number | null): Promise<boolean> {
  if (courseId == null) return true;
  const c = await db.query(`SELECT institution FROM wiserfiles_courses WHERE id = $1`, [courseId]);
  return hasFixedStudentRules(String(c.rows[0]?.institution ?? ""));
}

export const groupHasFixedRules = async (groupId: string) => courseHasFixedRules(await getGroupCourseId(groupId));

const CLOSED = "This group is closed. Choose another, or ask your lecturer.";
const FULL = "This group is full.";

const NUMBER_TAKEN = "This student number is already registered to another account. Sign in to your own account.";

/** A student number is a unique personal identifier at one institution: it
 *  must not be shared across accounts. Without an institution name, only this
 *  course can be compared. Students may share a device, but each must sign in
 *  to their own account to join. */
async function numberUsedByOther(q: { query(sql: string, params: unknown[]): Promise<{ rows: unknown[] }> }, studentId: string, userId: string, courseId: number | null): Promise<boolean> {
  const used = await q.query(
    `SELECT 1 FROM wiserfiles_group_members m JOIN wiserfiles_groups g ON g.id = m.group_id
     LEFT JOIN wiserfiles_courses c ON c.id = g.course_id
     LEFT JOIN wiserfiles_courses here ON here.id = $3
     WHERE m.student_id = $1 AND m.user_id <> $2
       AND (g.course_id IS NOT DISTINCT FROM $3 OR (here.institution <> '' AND c.institution = here.institution)) LIMIT 1`,
    [studentId, userId, courseId]
  );
  return used.rows.length > 0;
}

/** Once a student is in a group, whatever they asked for before is settled. */
const settleRequest = (client: PoolClient, userId: string, courseId: number | null) =>
  client.query(`DELETE FROM wiserfiles_group_requests WHERE user_id = $1 AND course_id = $2`, [userId, courseId]);

/** Holds a student's place in line, so two taps can't join two groups. */
const lockStudent = (client: PoolClient, userId: string) =>
  client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`group-member:${userId}`]);

export type GroupRecord = {
  id: string;
  name: string;
  schedule: string;
  capacity: number;
  courseId: number | null;
};

/** DB-backed group lookup (the static STUDY_GROUPS list predates courses). */
export async function getGroupRecord(groupId: string): Promise<GroupRecord | null> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT id, name, schedule, capacity, course_id FROM wiserfiles_groups WHERE id = $1`,
    [groupId]
  );
  if (!r.rows.length) return null;
  const x = r.rows[0];
  return {
    id: x.id as string,
    name: x.name as string,
    schedule: x.schedule as string,
    capacity: x.capacity as number,
    courseId: x.course_id == null ? null : Number(x.course_id),
  };
}

export async function getGroupCourseId(groupId: string): Promise<number | null> {
  const g = await getGroupRecord(groupId);
  return g?.courseId ?? null;
}

/** Group ids the caller is assigned to teach/assess (staff table). */
export async function listAssignedStaffGroupIds(userId: string): Promise<Set<string>> {
  await ensureMigrated();
  const r = await db.query(`SELECT group_id FROM wiserfiles_group_staff WHERE user_id = $1`, [userId]);
  return new Set(r.rows.map((x) => x.group_id as string));
}

export type StaffAssignment = { userId: string; role: string };

export async function listGroupStaff(groupId: string): Promise<StaffAssignment[]> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT user_id, role FROM wiserfiles_group_staff WHERE group_id = $1 ORDER BY role ASC, user_id ASC`,
    [groupId]
  );
  return r.rows.map((x) => ({ userId: x.user_id as string, role: x.role as string }));
}

export async function assignStaff(groupId: string, userId: string, role: "teacher" | "assistant"): Promise<boolean> {
  await ensureMigrated();
  const r = await db.query(
    `INSERT INTO wiserfiles_group_staff (group_id, user_id, role)
     VALUES ($1, $2, $3)
     ON CONFLICT (group_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [groupId, userId, role]
  );
  return (r.rowCount ?? 0) > 0;
}

export async function unassignStaff(groupId: string, userId: string): Promise<boolean> {
  await ensureMigrated();
  const r = await db.query(
    `DELETE FROM wiserfiles_group_staff WHERE group_id = $1 AND user_id = $2`,
    [groupId, userId]
  );
  return (r.rowCount ?? 0) > 0;
}

export async function joinGroup(
  userId: string,
  groupId: string,
  courseId: number | null,
  details: JoinDetails
): Promise<{ ok: boolean; error?: string; members?: number }> {
  await ensureGroupsSeeded();
  const group = await db.query(`SELECT course_id FROM wiserfiles_groups WHERE id = $1`, [groupId]);
  if (group.rows.length === 0) return { ok: false, error: "Unknown group." };
  const groupCourse = group.rows[0].course_id == null ? null : Number(group.rows[0].course_id);
  if (courseId != null && groupCourse !== courseId) return { ok: false, error: "Unknown group." };

  const name = details.name.trim();
  const surname = details.surname.trim();
  const programme = details.programme.trim();
  const studentId = details.studentId.trim();
  const wrong = checkStudentDetails({ name, surname, programme, studentId }, await courseHasFixedRules(groupCourse));
  if (wrong) return { ok: false, error: wrong };

  return inTransaction(async (client) => {
    await lockStudent(client, userId);
    // Locking the group row makes everyone else wait, so the count below stays
    // true until this student is in and a group can never go over its limit.
    const locked = await client.query(`SELECT capacity, is_open FROM wiserfiles_groups WHERE id = $1 FOR UPDATE`, [groupId]);
    if (!locked.rows.length) return { ok: false, error: "Unknown group." };
    const members = async () =>
      (await client.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_group_members WHERE group_id = $1`, [groupId])).rows[0].n as number;

    if (await numberUsedByOther(client, studentId, userId, groupCourse)) return { ok: false, error: NUMBER_TAKEN };

    // One group in each course. Moving goes through the switch flow, which
    // takes the marks along.
    const mine = await client.query(
      `SELECT m.group_id FROM wiserfiles_group_members m JOIN wiserfiles_groups g ON g.id = m.group_id
       WHERE m.user_id = $1 AND g.course_id IS NOT DISTINCT FROM $2`,
      [userId, groupCourse]
    );
    if (mine.rows.some((x) => x.group_id === groupId)) return { ok: true, members: await members() };
    if (mine.rows.length) return { ok: false, error: "You are already in another group — switch instead." };

    if (locked.rows[0].is_open === false) return { ok: false, error: CLOSED };
    if ((await members()) >= Number(locked.rows[0].capacity)) return { ok: false, error: FULL };

    await client.query(
      `INSERT INTO wiserfiles_group_members (user_id, group_id, name, surname, programme, student_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, groupId, name, surname, programme, studentId]
    );
    await settleRequest(client, userId, groupCourse);
    return { ok: true, members: await members() };
  });
}

// Copy a student's marks from one group to the corresponding sessions of
// another (matched by kind + sort_order), creating missing target sessions as
// needed. Called on a group switch so no earned marks are lost.
//
// Marks are keyed by the student's 6/9-digit student number (see
// saveAssessment), NOT the Clerk user id, so this must be passed the student
// number for the match to find anything.
async function migrateMarksBetweenGroups(client: PoolClient, studentNumber: string, fromGroupId: string, toGroupId: string): Promise<void> {
  await client.query(
    `INSERT INTO wiserfiles_group_sessions (group_id, kind, title, max_marks, max_set, sort_order)
     SELECT $2, f.kind, f.title, f.max_marks, f.max_set, f.sort_order
     FROM wiserfiles_group_sessions f
     WHERE f.group_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM wiserfiles_group_sessions t
         WHERE t.group_id = $2 AND t.kind = f.kind AND t.sort_order = f.sort_order
       )`,
    [fromGroupId, toGroupId]
  );
  await client.query(
    `INSERT INTO wiserfiles_assessment_marks (session_id, student_id, score, absent)
     SELECT t.id, m.student_id, m.score, m.absent
     FROM wiserfiles_assessment_marks m
     JOIN wiserfiles_group_sessions f ON f.id = m.session_id
     JOIN wiserfiles_group_sessions t ON t.group_id = $3 AND t.kind = f.kind AND t.sort_order = f.sort_order
     WHERE f.group_id = $1 AND m.student_id = $2
     ON CONFLICT (session_id, student_id) DO UPDATE SET score = EXCLUDED.score, absent = EXCLUDED.absent`,
    [fromGroupId, studentNumber, toGroupId]
  );
}

export async function switchGroup(
  userId: string,
  fromGroupId: string,
  toGroupId: string,
  courseId: number | null = null
): Promise<{ ok: boolean; error?: string }> {
  await ensureGroupsSeeded();
  if (fromGroupId === toGroupId) return { ok: false, error: "You are already in that group." };

  // One step: the student is never left without a group, or in two.
  return inTransaction(async (client) => {
    await lockStudent(client, userId);
    // Always in the same order, so two students swapping can't block each other.
    const locked = await client.query(
      `SELECT id, course_id, capacity, is_open FROM wiserfiles_groups WHERE id = ANY($1) ORDER BY id FOR UPDATE`,
      [[fromGroupId, toGroupId]]
    );
    const from = locked.rows.find((g) => g.id === fromGroupId);
    const to = locked.rows.find((g) => g.id === toGroupId);
    const inCourse = (g: { course_id: number | null }) => courseId == null || (g.course_id != null && Number(g.course_id) === courseId);

    const membership = await client.query(
      `SELECT name, surname, programme, student_id FROM wiserfiles_group_members WHERE user_id = $1 AND group_id = $2`,
      [userId, fromGroupId]
    );
    const member = membership.rows[0];
    if (!from || !member || !inCourse(from)) return { ok: false, error: "You are not a member of that group." };
    if (!to || !inCourse(to) || String(to.course_id) !== String(from.course_id)) return { ok: false, error: "Unknown target group." };
    if (to.is_open === false) return { ok: false, error: CLOSED };
    const count = await client.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_group_members WHERE group_id = $1`, [toGroupId]);
    if (Number(count.rows[0].n) >= Number(to.capacity)) return { ok: false, error: FULL };

    await migrateMarksBetweenGroups(client, member.student_id, fromGroupId, toGroupId);
    await client.query(`DELETE FROM wiserfiles_group_members WHERE user_id = $1 AND group_id = $2`, [userId, fromGroupId]);
    await client.query(
      `INSERT INTO wiserfiles_group_members (user_id, group_id, name, surname, programme, student_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, group_id) DO NOTHING`,
      [userId, toGroupId, member.name, member.surname, member.programme, member.student_id]
    );
    await client.query(
      `INSERT INTO wiserfiles_group_switch_log (user_id, student_id, name, surname, from_group_id, to_group_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, member.student_id, member.name, member.surname, fromGroupId, toGroupId]
    );
    await settleRequest(client, userId, from.course_id == null ? null : Number(from.course_id));
    return { ok: true };
  });
}

/** Gives up a student's seats when they leave a course. Marks are kept: they
 *  belong to the student number, and return if the student does. */
export async function leaveCourseGroups(userId: string, courseId: number): Promise<void> {
  await db.query(
    `DELETE FROM wiserfiles_group_members m USING wiserfiles_groups g
     WHERE g.id = m.group_id AND g.course_id = $2 AND m.user_id = $1`,
    [userId, courseId]
  );
  await db.query(`DELETE FROM wiserfiles_group_requests WHERE user_id = $1 AND course_id = $2`, [userId, courseId]);
}

// ── Asking for a group ──────────────────────────────────────────────
export type GroupPolicy = "approve" | "open";

export async function getGroupPolicy(courseId: number): Promise<GroupPolicy> {
  await ensureMigrated();
  const r = await db.query(`SELECT group_policy FROM wiserfiles_courses WHERE id = $1`, [courseId]);
  return r.rows[0]?.group_policy === "open" ? "open" : "approve";
}

/** Opening the groups lets in everyone who was waiting, as far as there is space. */
export async function setGroupPolicy(courseId: number, policy: GroupPolicy): Promise<AcceptResult> {
  await ensureMigrated();
  await db.query(`UPDATE wiserfiles_courses SET group_policy = $2 WHERE id = $1`, [courseId, policy]);
  return policy === "open" ? acceptGroupRequests(courseId) : { accepted: 0, failed: [] };
}

/** The student's group in a course, with the details they gave. */
async function currentMembership(userId: string, courseId: number) {
  const r = await db.query(
    `SELECT m.group_id, m.name, m.surname, m.programme, m.student_id FROM wiserfiles_group_members m
     JOIN wiserfiles_groups g ON g.id = m.group_id WHERE m.user_id = $1 AND g.course_id = $2 LIMIT 1`,
    [userId, courseId]
  );
  return r.rows[0] as { group_id: string; name: string; surname: string; programme: string; student_id: string } | undefined;
}

/** Asks the lecturer for a place in a group, or to move there. Asking again
 *  replaces the earlier request. */
export async function requestGroup(
  userId: string,
  groupId: string,
  courseId: number,
  details: JoinDetails
): Promise<{ ok: boolean; error?: string }> {
  await ensureGroupsSeeded();
  const group = await db.query(
    `SELECT is_open, capacity, (SELECT COUNT(*)::int FROM wiserfiles_group_members m WHERE m.group_id = g.id) AS members
     FROM wiserfiles_groups g WHERE id = $1 AND course_id = $2`,
    [groupId, courseId]
  );
  const target = group.rows[0];
  if (!target) return { ok: false, error: "Unknown group." };
  const current = await currentMembership(userId, courseId);
  if (current?.group_id === groupId) return { ok: false, error: "You are already in that group." };
  // Someone who is moving has given their details before.
  const who = current
    ? { name: current.name, surname: current.surname, programme: current.programme, studentId: current.student_id }
    : { name: details.name.trim(), surname: details.surname.trim(), programme: details.programme.trim(), studentId: details.studentId.trim() };
  if (!current) {
    const wrong = checkStudentDetails(who, await courseHasFixedRules(courseId));
    if (wrong) return { ok: false, error: wrong };
    if (await numberUsedByOther(db, who.studentId, userId, courseId)) return { ok: false, error: NUMBER_TAKEN };
  }
  if (target.is_open === false) return { ok: false, error: CLOSED };
  if (Number(target.members) >= Number(target.capacity)) return { ok: false, error: FULL };
  await db.query(
    `INSERT INTO wiserfiles_group_requests (user_id, course_id, group_id, name, surname, programme, student_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id, course_id) DO UPDATE
       SET group_id = EXCLUDED.group_id, name = EXCLUDED.name, surname = EXCLUDED.surname, programme = EXCLUDED.programme,
           student_id = EXCLUDED.student_id, status = 'pending', reason = '',
           -- Tapping twice for the same group keeps the place in the queue.
           created_at = CASE WHEN wiserfiles_group_requests.status = 'pending' AND wiserfiles_group_requests.group_id = EXCLUDED.group_id
                             THEN wiserfiles_group_requests.created_at ELSE NOW() END`,
    [userId, courseId, groupId, who.name, who.surname, who.programme, who.studentId]
  );
  return { ok: true };
}

export type MyGroupRequest = { groupId: string; groupName: string; status: "pending" | "declined"; reason: string };

export async function getMyGroupRequest(userId: string, courseId: number): Promise<MyGroupRequest | null> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT r.group_id, g.name, r.status, r.reason FROM wiserfiles_group_requests r
     JOIN wiserfiles_groups g ON g.id = r.group_id WHERE r.user_id = $1 AND r.course_id = $2`,
    [userId, courseId]
  );
  const x = r.rows[0];
  return x ? { groupId: x.group_id, groupName: x.name, status: x.status === "declined" ? "declined" : "pending", reason: x.reason } : null;
}

export async function cancelGroupRequest(userId: string, courseId: number): Promise<void> {
  await ensureMigrated();
  await db.query(`DELETE FROM wiserfiles_group_requests WHERE user_id = $1 AND course_id = $2`, [userId, courseId]);
}

export type GroupRequestRow = {
  userId: string;
  name: string;
  studentId: string;
  groupId: string;
  groupName: string;
  fromName: string;
  /** What the lecturer should look at first, or empty. */
  check: string;
};

/** Requests waiting for an answer, the oldest first. */
export async function listGroupRequests(courseId: number): Promise<GroupRequestRow[]> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT r.user_id, r.name, r.surname, r.student_id, r.group_id, g.name AS group_name, g.is_open, g.capacity,
            (SELECT COUNT(*)::int FROM wiserfiles_group_members m WHERE m.group_id = g.id) AS members,
            COALESCE((SELECT g2.name FROM wiserfiles_group_members m JOIN wiserfiles_groups g2 ON g2.id = m.group_id
              WHERE m.user_id = r.user_id AND g2.course_id = r.course_id LIMIT 1), '') AS from_name,
            ROW_NUMBER() OVER (PARTITION BY r.group_id ORDER BY r.created_at, r.user_id)::int AS place,
            COUNT(*) OVER (PARTITION BY r.student_id)::int AS same_number
     FROM wiserfiles_group_requests r JOIN wiserfiles_groups g ON g.id = r.group_id
     WHERE r.course_id = $1 AND r.status = 'pending' ORDER BY r.created_at, r.user_id`,
    [courseId]
  );
  return r.rows.map((x) => {
    const space = Math.max(0, Number(x.capacity) - Number(x.members));
    let check = "";
    if (x.is_open === false) check = `${x.group_name} is closed now.`;
    else if (x.place > space) check = space ? `${x.group_name} has space for ${space} more only.` : `${x.group_name} is full.`;
    else if (x.same_number > 1) check = "Another request has the same student number.";
    return {
      userId: x.user_id, name: `${x.name} ${x.surname}`.trim(), studentId: x.student_id,
      groupId: x.group_id, groupName: x.group_name, fromName: x.from_name, check,
    };
  });
}

export type AcceptResult = { accepted: number; failed: { name: string; error: string }[] };

/** Accepts some requests, or all of them. Each student goes in one at a time
 *  through the ordinary join, so the limits and the marks are always right;
 *  whoever does not fit keeps their request and is reported. */
export async function acceptGroupRequests(courseId: number, userIds?: string[]): Promise<AcceptResult> {
  await ensureMigrated();
  const waiting = await db.query(
    `SELECT user_id, group_id, name, surname, programme, student_id FROM wiserfiles_group_requests
     WHERE course_id = $1 AND status = 'pending' AND ($2::text[] IS NULL OR user_id = ANY($2)) ORDER BY created_at, user_id`,
    [courseId, userIds ?? null]
  );
  const result: AcceptResult = { accepted: 0, failed: [] };
  for (const r of waiting.rows) {
    const current = await currentMembership(r.user_id, courseId);
    const done = current && current.group_id !== r.group_id
      ? await switchGroup(r.user_id, current.group_id, r.group_id, courseId)
      : await joinGroup(r.user_id, r.group_id, courseId, { name: r.name, surname: r.surname, programme: r.programme, studentId: r.student_id });
    if (done.ok) result.accepted += 1;
    else result.failed.push({ name: `${r.name} ${r.surname}`.trim(), error: done.error ?? "" });
  }
  return result;
}

export async function declineGroupRequest(courseId: number, userId: string, reason: string): Promise<boolean> {
  await ensureMigrated();
  const r = await db.query(
    `UPDATE wiserfiles_group_requests SET status = 'declined', reason = $3
     WHERE course_id = $1 AND user_id = $2 AND status = 'pending' RETURNING user_id`,
    [courseId, userId, reason.trim().slice(0, 300)]
  );
  return r.rows.length > 0;
}

/** Opens or closes a group for new students. */
export async function setGroupOpen(groupId: string, isOpen: boolean): Promise<boolean> {
  await ensureMigrated();
  const r = await db.query(`UPDATE wiserfiles_groups SET is_open = $2 WHERE id = $1`, [groupId, isOpen]);
  return (r.rowCount ?? 0) > 0;
}

/** Creates a set of groups in one go: Group A, Group B and so on. */
export async function createGroupSet(courseId: number, count: number, capacity: number): Promise<number> {
  await ensureMigrated();
  const taken = await db.query(`SELECT name FROM wiserfiles_groups WHERE course_id = $1`, [courseId]);
  const names = nextGroupNames(Math.max(1, Math.min(26, Math.round(count) || 1)), taken.rows.map((g) => String(g.name)));
  for (const name of names) {
    await createGroup({ name, schedule: "", capacity, sessionCount: 4, testCount: 3, examCount: 1, courseId });
  }
  return names.length;
}

export type GroupSwitchRow = {
  id: number;
  userId: string;
  studentId: string;
  name: string;
  surname: string;
  fromGroupId: string;
  toGroupId: string;
  fromName: string;
  toName: string;
  switchedAt: string;
};

export async function listGroupSwitches(): Promise<GroupSwitchRow[]> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT s.id, s.user_id, s.student_id, s.name, s.surname,
            s.from_group_id, s.to_group_id, s.switched_at,
            COALESCE(g1.name, s.from_group_id) AS from_name,
            COALESCE(g2.name, s.to_group_id) AS to_name
     FROM wiserfiles_group_switch_log s
     LEFT JOIN wiserfiles_groups g1 ON g1.id = s.from_group_id
     LEFT JOIN wiserfiles_groups g2 ON g2.id = s.to_group_id
     ORDER BY s.switched_at DESC
     LIMIT 200`
  );
  return r.rows.map((x) => ({
    id: x.id as number,
    userId: x.user_id as string,
    studentId: x.student_id as string,
    name: x.name as string,
    surname: x.surname as string,
    fromGroupId: x.from_group_id as string,
    toGroupId: x.to_group_id as string,
    fromName: x.from_name as string,
    toName: x.to_name as string,
    switchedAt: x.switched_at as string,
  }));
}

export type UpdateMemberDetails = {
  name: string;
  surname: string;
  programme: string;
  studentId: string;
};

/** Admin edit of a group member's personal details. Updates the existing
 *  membership row in place (keyed by user_id + group_id) — it never creates a
 *  membership or touches the Clerk account. Marks are keyed by the student
 *  number, so when that number changes this group's marks move with it. */
export async function updateGroupMember(
  groupId: string,
  memberUserId: string,
  details: UpdateMemberDetails,
  fixedRules = true
): Promise<{ ok: boolean; error?: string; notFound?: boolean }> {
  await ensureMigrated();

  const name = details.name.trim();
  const surname = details.surname.trim();
  const programme = details.programme.trim();
  const studentId = details.studentId.trim();
  const wrong = checkStudentDetails({ name, surname, programme, studentId }, fixedRules);
  if (wrong) return { ok: false, error: wrong };

  const existing = await db.query(
    `SELECT student_id FROM wiserfiles_group_members WHERE user_id = $1 AND group_id = $2`,
    [memberUserId, groupId]
  );
  if (existing.rows.length === 0) {
    return { ok: false, notFound: true, error: "Student not found in this group." };
  }
  const oldStudentId = existing.rows[0].student_id as string;

  // A student number is a unique personal identifier and the key for marks,
  // so it must not be shared across accounts.
  const usedByOther = await db.query(
    `SELECT 1 FROM wiserfiles_group_members WHERE student_id = $1 AND user_id <> $2 LIMIT 1`,
    [studentId, memberUserId]
  );
  if (usedByOther.rows.length > 0) {
    return { ok: false, error: "This student number is already registered to another account." };
  }

  await db.query(
    `UPDATE wiserfiles_group_members SET name = $3, surname = $4, programme = $5, student_id = $6
     WHERE user_id = $1 AND group_id = $2`,
    [memberUserId, groupId, name, surname, programme, studentId]
  );

  if (oldStudentId !== studentId) {
    await db.query(
      `UPDATE wiserfiles_assessment_marks m
       SET student_id = $3
       WHERE m.student_id = $2
         AND m.session_id IN (SELECT id FROM wiserfiles_group_sessions WHERE group_id = $1)`,
      [groupId, oldStudentId, studentId]
    );
  }

  return { ok: true };
}

/** Admin delete of a single group membership. Removes the membership row, the
 *  student's marks in THIS group, and the switch-log rows for that
 *  user/student number — never the Clerk account or other memberships that
 *  share the same account. */
export async function deleteGroupMember(
  groupId: string,
  memberUserId: string
): Promise<{ ok: boolean; error?: string; notFound?: boolean }> {
  await ensureMigrated();

  const existing = await db.query(
    `SELECT student_id FROM wiserfiles_group_members WHERE user_id = $1 AND group_id = $2`,
    [memberUserId, groupId]
  );
  if (existing.rows.length === 0) {
    return { ok: false, notFound: true, error: "Student not found in this group." };
  }
  const studentId = existing.rows[0].student_id as string;

  await db.query(
    `DELETE FROM wiserfiles_group_members WHERE user_id = $1 AND group_id = $2`,
    [memberUserId, groupId]
  );
  await db.query(
    `DELETE FROM wiserfiles_assessment_marks
     WHERE student_id = $1
       AND session_id IN (SELECT id FROM wiserfiles_group_sessions WHERE group_id = $2)`,
    [studentId, groupId]
  );
  await db.query(
    `DELETE FROM wiserfiles_group_switch_log WHERE user_id = $1 AND student_id = $2`,
    [memberUserId, studentId]
  );

  return { ok: true };
}

export async function updateGroup(
  groupId: string,
  fields: { name: string; schedule: string; capacity: number; sessionCount: number; testCount: number; examCount: number }
): Promise<boolean> {
  await ensureMigrated();
  const capacity = Math.max(1, Math.min(200, Math.round(fields.capacity) || 50));
  const sessionCount = Math.max(0, Math.min(50, Math.round(fields.sessionCount) || 0));
  const testCount = Math.max(0, Math.min(20, Math.round(fields.testCount) || 0));
  const examCount = Math.max(0, Math.min(20, Math.round(fields.examCount) || 0));
  const r = await db.query(
    `UPDATE wiserfiles_groups SET name = $2, schedule = $3, capacity = $4, session_count = $5, test_count = $6, exam_count = $7 WHERE id = $1`,
    [groupId, fields.name.trim() || "Group", fields.schedule.trim(), capacity, sessionCount, testCount, examCount]
  );
  return (r.rowCount ?? 0) > 0;
}

export async function createGroup(fields: {
  name: string;
  schedule: string;
  capacity: number;
  sessionCount: number;
  testCount: number;
  examCount: number;
  courseId: number;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  await ensureMigrated();
  const name = fields.name.trim();
  if (!name) return { ok: false, error: "Name is required." };
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "group";
  const id = `group-${slug}-${randomBytes(4).toString("hex")}`;
  const capacity = Math.max(1, Math.min(200, Math.round(fields.capacity) || 50));
  const sessionCount = Math.max(0, Math.min(50, Math.round(fields.sessionCount) || 0));
  const testCount = Math.max(0, Math.min(20, Math.round(fields.testCount) || 0));
  const examCount = Math.max(0, Math.min(20, Math.round(fields.examCount) || 0));
  const sort = await db.query(
    `SELECT COALESCE(MAX(sort_order), -1)::int + 1 AS n FROM wiserfiles_groups WHERE course_id = $1`,
    [fields.courseId]
  );
  await db.query(
    `INSERT INTO wiserfiles_groups (id, name, schedule, capacity, session_count, test_count, exam_count, sort_order, course_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, name, fields.schedule.trim(), capacity, sessionCount, testCount, examCount, sort.rows[0]?.n ?? 0, fields.courseId]
  );
  return { ok: true, id };
}

export async function deleteGroup(groupId: string): Promise<boolean> {
  await ensureMigrated();
  // Members have no FK, so remove them explicitly; sessions cascade to marks.
  await db.query(`DELETE FROM wiserfiles_group_members WHERE group_id = $1`, [groupId]);
  await db.query(`DELETE FROM wiserfiles_group_sessions WHERE group_id = $1`, [groupId]);
  const r = await db.query(`DELETE FROM wiserfiles_groups WHERE id = $1`, [groupId]);
  return (r.rowCount ?? 0) > 0;
}

export async function listGroupMembers(groupId: string): Promise<GroupMember[]> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT name, surname, programme, student_id, joined_at
     FROM wiserfiles_group_members
     WHERE group_id = $1
     ORDER BY LOWER(programme) ASC, LOWER(surname) ASC, LOWER(name) ASC`,
    [groupId]
  );
  return r.rows.map((x) => ({
    name: x.name as string,
    surname: x.surname as string,
    programme: x.programme as string,
    studentId: x.student_id as string,
    joinedAt: x.joined_at as string,
  }));
}

export type AggregatedMember = GroupMember & { groupName: string };

export async function listAllGroupMembers(): Promise<AggregatedMember[]> {
  await ensureGroupsSeeded();
  const r = await db.query(
    `SELECT m.name, m.surname, m.programme, m.student_id, m.joined_at,
            g.name AS group_name
     FROM wiserfiles_group_members m
     JOIN wiserfiles_groups g ON g.id = m.group_id
     ORDER BY g.sort_order ASC, LOWER(m.programme) ASC, LOWER(m.surname) ASC, LOWER(m.name) ASC`
  );
  return r.rows.map((x) => ({
    name: x.name as string,
    surname: x.surname as string,
    programme: x.programme as string,
    studentId: x.student_id as string,
    joinedAt: x.joined_at as string,
    groupName: x.group_name as string,
  }));
}

export type MultiJoinRow = {
  userId: string;
  name: string;
  surname: string;
  studentId: string;
  groups: string[];
};

/** Accounts holding membership in more than one practical group (a legacy\n *  multi-join state, now prevented). Used to flag duplicates for cleanup. */
export async function listMultiJoinMembers(): Promise<MultiJoinRow[]> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT MAX(m.user_id) AS user_id, MAX(m.name) AS name, MAX(m.surname) AS surname, m.student_id,
            COUNT(DISTINCT m.group_id)::int AS n,
            string_agg(g.name, ', ' ORDER BY g.sort_order) AS groups
     FROM wiserfiles_group_members m
     JOIN wiserfiles_groups g ON g.id = m.group_id
     GROUP BY m.student_id, g.course_id
     HAVING COUNT(DISTINCT m.group_id) > 1
     ORDER BY n DESC, MAX(m.surname) ASC`
  );
  return r.rows.map((x) => ({
    userId: x.user_id as string,
    name: x.name as string,
    surname: x.surname as string,
    studentId: x.student_id as string,
    groups: String(x.groups || "").split(", ").filter(Boolean),
  }));
}
