import { auth } from "@clerk/nextjs/server";
import { getUserRole, isCourseMember, isCourseTeacher, resolveUserIdByEmail, getEmailForUser } from "@/lib/user-roles";
import { closedToStudents } from "@/lib/course-period-store";
import {
  listGroups,
  joinGroup,
  switchGroup,
  updateGroup,
  createGroup,
  deleteGroup,
  updateGroupMember,
  deleteGroupMember,
  getGroupCourseId,
  listAssignedStaffGroupIds,
  listGroupStaff,
  assignStaff,
  unassignStaff,
  setGroupOpen,
  createGroupSet,
  knownStudentDetails,
  groupHasFixedRules,
  getGroupPolicy,
  setGroupPolicy,
  requestGroup,
  getMyGroupRequest,
  cancelGroupRequest,
  listGroupRequests,
  acceptGroupRequests,
  declineGroupRequest,
} from "@/lib/groups-store";

/** A closed course keeps its groups as they are. */
const studentsStopped = async (courseId: number, isTeacher: boolean) => (isTeacher ? null : closedToStudents(courseId));

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const url = new URL(request.url);
  const courseIdRaw = url.searchParams.get("courseId");
  const courseId = courseIdRaw ? Number(courseIdRaw) : null;

  // The shared Postgres pool can hit a transient connect timeout after a
  // deploy; retry a couple of times so the dialog fills instead of failing.
  let role = "user";
  let groups;
  let assigned = new Set<string>();
  let canManage = false;
  for (let attempt = 0; ; attempt++) {
    try {
      role = userId ? await getUserRole(userId) : "user";
      groups = await listGroups(userId ?? null, courseId);
      if (userId) {
        assigned = await listAssignedStaffGroupIds(userId);
        canManage = courseId != null ? await isCourseTeacher(userId, courseId) : role === "admin";
      }
      break;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (attempt >= 2 || !msg.includes("timeout exceeded when trying to connect")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
    }
  }

  // Practical groups belong to a class: only its members and staff see them.
  const courseAccess = new Map<number, boolean>();
  const visible = [];
  for (const g of groups) {
    let ok = role === "admin" || canManage || assigned.has(g.id) || g.joined;
    if (!ok && g.courseId != null) {
      if (!courseAccess.has(g.courseId)) courseAccess.set(g.courseId, await isCourseMember(userId, g.courseId));
      ok = courseAccess.get(g.courseId) === true;
    }
    if (ok) visible.push(g);
  }

  const withAccess = visible.map((g) => ({
    ...g,
    canAssess: role === "admin" || canManage || assigned.has(g.id),
  }));

  return Response.json({
    groups: withAccess,
    signedIn: Boolean(userId),
    isAdmin: role === "admin",
    isAssistant: role === "assistant",
    isCourseTeacher: canManage,
    role,
    me: await knownStudentDetails(userId),
    ...(courseId != null && (canManage || visible.length)
      ? {
          policy: await getGroupPolicy(courseId),
          myRequest: await getMyGroupRequest(userId, courseId),
          requests: canManage ? await listGroupRequests(courseId) : [],
        }
      : {}),
  });
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in to join a group.", 401);

  const body = (await request.json().catch(() => null)) as {
    action?: string;
    groupId?: string;
    toGroupId?: string;
    memberUserId?: string;
    email?: string;
    courseId?: number;
    role?: string;
    name?: string;
    surname?: string;
    programme?: string;
    studentId?: string;
    schedule?: string;
    capacity?: number;
    sessionCount?: number;
    testCount?: number;
    examCount?: number;
    count?: number;
    isOpen?: boolean;
    policy?: string;
    userIds?: string[];
    reason?: string;
  } | null;

  // ── Several groups at once ─────────────────────────────────────
  if (body?.action === "create-set") {
    const target = Number(body.courseId);
    if (!target) return jsonError("courseId is required.", 400);
    if (!(await isCourseTeacher(userId, target))) return jsonError("Teacher access required.", 403);
    const created = await createGroupSet(target, Number(body.count) || 1, Number(body.capacity) || 50);
    return Response.json({ ok: true, created });
  }

  // ── Requests: what the lecturer answers, and what a student takes back ──
  if (body?.action === "set-policy" || body?.action === "accept-requests" || body?.action === "decline-request") {
    const target = Number(body.courseId);
    if (!target) return jsonError("courseId is required.", 400);
    if (!(await isCourseTeacher(userId, target))) return jsonError("Teacher access required.", 403);
    if (body.action === "set-policy") {
      if (body.policy !== "open" && body.policy !== "approve") return jsonError("Unknown setting.", 400);
      return Response.json({ ok: true, ...(await setGroupPolicy(target, body.policy)) });
    }
    if (body.action === "accept-requests") {
      const ids = Array.isArray(body.userIds) ? body.userIds.map(String).slice(0, 1000) : [];
      return Response.json({ ok: true, ...(await acceptGroupRequests(target, ids)) });
    }
    const reason = String(body.reason || "").trim();
    if (!reason) return jsonError("Give the student a reason.", 400);
    const answered = await declineGroupRequest(target, String(body.memberUserId || ""), reason);
    return answered ? Response.json({ ok: true }) : jsonError("That request was already answered.", 409);
  }
  if (body?.action === "cancel-request") {
    if (!Number(body.courseId)) return jsonError("courseId is required.", 400);
    await cancelGroupRequest(userId, Number(body.courseId));
    return Response.json({ ok: true });
  }
  if (!body || typeof body.groupId !== "string") return jsonError("Invalid payload.", 400);

  const courseId = typeof body.courseId === "number" ? body.courseId : null;
  const groupId: string = body.groupId;

  async function groupCourseId(): Promise<number | null> {
    return getGroupCourseId(groupId);
  }

  if (body.action === "create") {
    if (courseId == null) return jsonError("courseId is required.", 400);
    if (!(await isCourseTeacher(userId, courseId))) return jsonError("Teacher access required.", 403);
    const result = await createGroup({
      name: typeof body.name === "string" ? body.name : "",
      schedule: typeof body.schedule === "string" ? body.schedule : "",
      capacity: typeof body.capacity === "number" ? body.capacity : 50,
      sessionCount: typeof body.sessionCount === "number" ? body.sessionCount : 4,
      testCount: typeof body.testCount === "number" ? body.testCount : 3,
      examCount: typeof body.examCount === "number" ? body.examCount : 1,
      courseId,
    });
    if (!result.ok) return jsonError(result.error || "Could not create the group.", 400);
    return Response.json({ ok: true, id: result.id });
  }

  if (body.action === "delete") {
    const gCourseId = await groupCourseId();
    if (gCourseId == null) return jsonError("Group not found.", 404);
    if (!(await isCourseTeacher(userId, gCourseId))) return jsonError("Teacher access required.", 403);
    const ok = await deleteGroup(body.groupId);
    if (!ok) return jsonError("Group not found.", 404);
    return Response.json({ ok: true });
  }

  if (body.action === "update") {
    const gCourseId = await groupCourseId();
    if (gCourseId == null) return jsonError("Group not found.", 404);
    if (!(await isCourseTeacher(userId, gCourseId))) return jsonError("Teacher access required.", 403);
    const ok = await updateGroup(body.groupId, {
      name: typeof body.name === "string" ? body.name : "",
      schedule: typeof body.schedule === "string" ? body.schedule : "",
      capacity: typeof body.capacity === "number" ? body.capacity : 50,
      sessionCount: typeof body.sessionCount === "number" ? body.sessionCount : 4,
      testCount: typeof body.testCount === "number" ? body.testCount : 3,
      examCount: typeof body.examCount === "number" ? body.examCount : 1,
    });
    if (!ok) return jsonError("Group not found.", 404);
    return Response.json({ ok: true });
  }

  if (body.action === "set-open") {
    const gCourseId = await groupCourseId();
    if (gCourseId == null) return jsonError("Group not found.", 404);
    if (!(await isCourseTeacher(userId, gCourseId))) return jsonError("Teacher access required.", 403);
    await setGroupOpen(groupId, body.isOpen === true);
    return Response.json({ ok: true, isOpen: body.isOpen === true });
  }

  if (body.action === "join") {
    if (courseId == null) return jsonError("courseId is required.", 400);
    const isTeacher = await isCourseTeacher(userId, courseId);
    if (!isTeacher && !(await isCourseMember(userId, courseId))) return jsonError("Join this course before choosing a group.", 403);
    const stopped = await studentsStopped(courseId, isTeacher);
    if (stopped) return jsonError(stopped, 403);
    const details = {
      name: typeof body.name === "string" ? body.name : "",
      surname: typeof body.surname === "string" ? body.surname : "",
      programme: typeof body.programme === "string" ? body.programme : "",
      studentId: typeof body.studentId === "string" ? body.studentId : "",
    };
    if (!isTeacher && (await getGroupPolicy(courseId)) === "approve") {
      const asked = await requestGroup(userId, groupId, courseId, details);
      return asked.ok ? Response.json({ ok: true, pending: true }) : jsonError(asked.error || "Could not send your request.", 409);
    }
    const result = await joinGroup(userId, body.groupId, courseId, details);
    if (!result.ok) return jsonError(result.error || "Could not join the group.", 409);
    return Response.json({ ok: true, joined: true, members: result.members });
  }

  if (body.action === "switch") {
    if (typeof body.toGroupId !== "string") return jsonError("Target group required.", 400);
    if (courseId == null) return jsonError("courseId is required.", 400);
    if (!(await isCourseMember(userId, courseId))) return jsonError("Join this course before choosing a group.", 403);
    const isTeacher = await isCourseTeacher(userId, courseId);
    const stopped = await studentsStopped(courseId, isTeacher);
    if (stopped) return jsonError(stopped, 403);
    if (!isTeacher && (await getGroupPolicy(courseId)) === "approve") {
      // Only someone already in a group can move; a first choice needs their details.
      const mine = (await listGroups(userId, courseId)).some((g) => g.id === groupId && g.joined);
      if (!mine) return jsonError("You are not a member of that group.", 409);
      const asked = await requestGroup(userId, body.toGroupId, courseId, { name: "", surname: "", programme: "", studentId: "" });
      return asked.ok ? Response.json({ ok: true, pending: true }) : jsonError(asked.error || "Could not send your request.", 409);
    }
    const result = await switchGroup(userId, body.groupId, body.toGroupId, courseId);
    if (!result.ok) return jsonError(result.error || "Could not switch groups.", 409);
    return Response.json({ ok: true, joined: true });
  }

  if (body.action === "update-member") {
    const gCourseId = await groupCourseId();
    if ((await getUserRole(userId)) !== "admin" && !(gCourseId != null && (await isCourseTeacher(userId, gCourseId)))) {
      return jsonError("Teacher access required.", 403);
    }
    if (typeof body.memberUserId !== "string") return jsonError("Invalid payload.", 400);
    const result = await updateGroupMember(body.groupId, body.memberUserId, {
      name: typeof body.name === "string" ? body.name : "",
      surname: typeof body.surname === "string" ? body.surname : "",
      programme: typeof body.programme === "string" ? body.programme : "",
      studentId: typeof body.studentId === "string" ? body.studentId : "",
    }, await groupHasFixedRules(body.groupId));
    if (result.notFound) return jsonError(result.error || "Student not found.", 404);
    if (!result.ok) return jsonError(result.error || "Could not update the student.", 400);
    return Response.json({ ok: true });
  }

  if (body.action === "delete-member") {
    const gCourseId = await groupCourseId();
    if ((await getUserRole(userId)) !== "admin" && !(gCourseId != null && (await isCourseTeacher(userId, gCourseId)))) {
      return jsonError("Teacher access required.", 403);
    }
    if (typeof body.memberUserId !== "string") return jsonError("Invalid payload.", 400);
    const result = await deleteGroupMember(body.groupId, body.memberUserId);
    if (result.notFound) return jsonError(result.error || "Student not found.", 404);
    if (!result.ok) return jsonError(result.error || "Could not delete the student.", 400);
    return Response.json({ ok: true });
  }

  // ── Staff assignment (assistant/lecturer ↔ group) ──────────────
  if (body.action === "assign-staff") {
    const gCourseId = await groupCourseId();
    if (gCourseId == null) return jsonError("Group not found.", 404);
    if (!(await isCourseTeacher(userId, gCourseId))) return jsonError("Teacher access required.", 403);

    let targetUserId = typeof body.memberUserId === "string" ? body.memberUserId : "";
    if (!targetUserId && typeof body.email === "string" && body.email.trim()) {
      targetUserId = (await resolveUserIdByEmail(body.email.trim())) ?? "";
    }
    if (!targetUserId) return jsonError("memberUserId or a matching email is required.", 400);

    await assignStaff(body.groupId, targetUserId, body.role === "teacher" ? "teacher" : "assistant");
    return Response.json({ ok: true });
  }

  if (body.action === "unassign-staff") {
    const gCourseId = await groupCourseId();
    if (gCourseId == null) return jsonError("Group not found.", 404);
    if (!(await isCourseTeacher(userId, gCourseId))) return jsonError("Teacher access required.", 403);

    const targetUserId = typeof body.memberUserId === "string" ? body.memberUserId : "";
    if (!targetUserId) return jsonError("memberUserId is required.", 400);
    const ok = await unassignStaff(body.groupId, targetUserId);
    if (!ok) return jsonError("Staff assignment not found.", 404);
    return Response.json({ ok: true });
  }

  if (body.action === "list-staff") {
    const gCourseId = await groupCourseId();
    if (gCourseId == null) return jsonError("Group not found.", 404);
    if (!(await isCourseTeacher(userId, gCourseId))) return jsonError("Teacher access required.", 403);

    const staff = await listGroupStaff(body.groupId);
    const withEmail = await Promise.all(
      staff.map(async (s) => ({ userId: s.userId, role: s.role, email: await getEmailForUser(s.userId) }))
    );
    return Response.json({ staff: withEmail });
  }

  return jsonError("Unknown action.", 400);
}
