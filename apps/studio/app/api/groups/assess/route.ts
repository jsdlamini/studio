import { auth } from "@clerk/nextjs/server";
import { getUserRole, isCourseTeacher } from "@/lib/user-roles";
import { CLASS_ASSESS_GROUP } from "@/lib/groups";
import { getGroupCourseId, listAssignedStaffGroupIds } from "@/lib/groups-store";
import {
  getAssessment,
  getAssessmentForClass,
  readScheme,
  saveAssessment,
  saveAssessmentForClass,
  saveFinalRule,
  saveScheme,
  setMaxMarks,
  type AssessMark,
} from "@/lib/assess-store";
import { readFinalRule } from "@/lib/final-mark";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

async function resolveAssessor(): Promise<{ userId: string; role: string; assigned: Set<string> } | null> {
  const { userId } = await auth();
  if (!userId) return null;
  const role = await getUserRole(userId);
  const assigned = await listAssignedStaffGroupIds(userId);
  return { userId, role, assigned };
}

/** Assistants mark the groups they are assigned to. A course's own lecturer
 *  marks all of its groups. */
async function canAssessGroup(assessor: { userId: string; role: string; assigned: Set<string> }, groupId: string): Promise<boolean> {
  if (assessor.role === "admin" || assessor.assigned.has(groupId)) return true;
  const courseId = await getGroupCourseId(groupId);
  return courseId != null && (await isCourseTeacher(assessor.userId, courseId));
}

/** What there is to mark, what it is out of and how CA is worked out hold for
 *  the whole course: only its teacher and admins can change them. */
async function canSetUpIn(assessor: { userId: string; role: string }, courseId: number | null): Promise<boolean> {
  return assessor.role === "admin" || (courseId != null && (await isCourseTeacher(assessor.userId, courseId)));
}

const isMark = (m: unknown): m is AssessMark => {
  const x = m as AssessMark | null;
  return Boolean(x) && Number.isInteger(x?.itemId) && typeof x?.studentId === "string" && (x.score == null || typeof x.score === "number");
};

export async function GET(request: Request) {
  const assessor = await resolveAssessor();
  if (!assessor) return jsonError("Assessor access required.", 403);

  const url = new URL(request.url);
  const groupId = url.searchParams.get("group") || "";
  if (groupId === CLASS_ASSESS_GROUP) {
    const courseId = Number(url.searchParams.get("courseId"));
    if (!courseId) return jsonError("courseId is required.", 400);
    if (!(await isCourseTeacher(assessor.userId, courseId))) return jsonError("Teacher access required.", 403);
    return Response.json({ ...(await getAssessmentForClass(courseId)), canSetUp: true });
  }
  if (!groupId) return jsonError("Group required.", 400);
  if (!(await canAssessGroup(assessor, groupId))) return jsonError("Assessor access required.", 403);

  const data = await getAssessment(groupId);
  const courseId = await getGroupCourseId(groupId);
  return Response.json({ ...data, canSetUp: courseId != null && (await canSetUpIn(assessor, courseId)) });
}

export async function POST(request: Request) {
  const assessor = await resolveAssessor();
  if (!assessor) return jsonError("Assessor access required.", 403);

  const body = (await request.json().catch(() => null)) as {
    groupId?: string;
    courseId?: number;
    marks?: unknown;
    itemId?: number;
    maxMarks?: number;
    scheme?: unknown;
    final?: unknown;
  } | null;
  if (!body || typeof body.groupId !== "string") return jsonError("Invalid payload.", 400);

  const wholeClass = body.groupId === CLASS_ASSESS_GROUP;
  const courseId = wholeClass ? Number(body.courseId) : await getGroupCourseId(body.groupId);
  if (wholeClass) {
    if (!courseId) return jsonError("courseId is required.", 400);
    if (!(await isCourseTeacher(assessor.userId, courseId))) return jsonError("Teacher access required.", 403);
  } else if (!(await canAssessGroup(assessor, body.groupId))) {
    return jsonError("Assessor access required.", 403);
  }

  if (body.scheme !== undefined) {
    if (courseId == null || !(await canSetUpIn(assessor, courseId))) return jsonError("Only the course's teacher or an admin can change this.", 403);
    const scheme = readScheme(body.scheme);
    if (!scheme) return jsonError("That setup could not be read.", 400);
    const saved = await saveScheme(courseId, scheme);
    if (!saved.ok) return Response.json(saved, { status: "removing" in saved ? 409 : 400 });
    const sheet = wholeClass ? await getAssessmentForClass(courseId) : await getAssessment(body.groupId);
    return Response.json({ ok: true, sheet: { ...sheet, canSetUp: true } });
  }

  if (body.final !== undefined) {
    if (courseId == null || !(await canSetUpIn(assessor, courseId))) return jsonError("Only the course's teacher or an admin can change this.", 403);
    const rule = body.final === null ? null : readFinalRule(body.final);
    if (body.final !== null && !rule) return jsonError("Those numbers could not be used. Every one is a percentage.", 400);
    const saved = await saveFinalRule(courseId, rule);
    return saved.ok ? Response.json({ ok: true }) : jsonError(saved.error, 400);
  }

  let result;
  if (body.maxMarks !== undefined) {
    if (!(await canSetUpIn(assessor, courseId))) return jsonError("Only the lecturer can change this.", 403);
    result = await setMaxMarks({ courseId, groupId: wholeClass ? null : body.groupId, itemId: Number(body.itemId) }, Number(body.maxMarks));
  } else {
    const marks = body.marks;
    if (!Array.isArray(marks) || marks.length > 5000 || !marks.every(isMark)) return jsonError("Those marks could not be read.", 400);
    result = wholeClass ? await saveAssessmentForClass(marks, courseId as number) : await saveAssessment(body.groupId, marks);
  }
  return result.ok ? Response.json({ ok: true }) : jsonError(result.error, 400);
}
