import { auth } from "@clerk/nextjs/server";
import { getUserRole, isCourseTeacher } from "@/lib/user-roles";
import { getGroupRecord, listAssignedStaffGroupIds, getGroupCourseId } from "@/lib/groups-store";
import { getAssessment } from "@/lib/assess-store";
import { formatCa, toPercent, workOutCa } from "@/lib/assessment-ca";
import { xlsxResponse } from "@/lib/xlsx-table";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required." }, { status: 401 });

  const url = new URL(request.url);
  const groupId = url.searchParams.get("group") || "";

  const role = await getUserRole(userId);
  // Admin assesses everything; an assistant/lecturer may export only groups
  // they are assigned to teach/assess.
  if (role !== "admin") {
    const assigned = await listAssignedStaffGroupIds(userId);
    const courseId = await getGroupCourseId(groupId);
    if (!assigned.has(groupId) && !(courseId != null && (await isCourseTeacher(userId, courseId)))) {
      return Response.json({ error: "Assessor access required." }, { status: 403 });
    }
  }

  const group = await getGroupRecord(groupId);
  if (!group) return Response.json({ error: "Unknown group." }, { status: 404 });

  const { students, items, marks, rule } = await getAssessment(groupId);
  const byKey = new Map(marks.map((m) => [`${m.itemId}:${m.studentId}`, m]));
  const work = items.filter((i) => i.kind !== "exam");
  const exams = items.filter((i) => i.kind === "exam");
  const head = (i: (typeof items)[number]) => (i.maxMarks === 100 ? [`${i.title} (%)`] : [`${i.title} (out of ${i.maxMarks})`, `${i.title} (%)`]);
  const cells = (i: (typeof items)[number], studentId: string) => {
    const m = byKey.get(`${i.id}:${studentId}`);
    const mark = m?.absent ? "Absent" : m?.score ?? null;
    const percent = m?.score == null ? null : Number(formatCa(toPercent(m.score, i.maxMarks) as number));
    return i.maxMarks === 100 ? [mark] : [mark, percent];
  };
  const payload = {
    headers: ["Student ID", "Name", "Surname", "Programme", ...work.flatMap(head), "CA", ...exams.flatMap(head)],
    rows: students.map((s) => {
      const ca = workOutCa(items, (i) => byKey.get(`${i.id}:${s.studentId}`), rule).ca;
      return [s.studentId, s.name, s.surname, s.programme, ...work.flatMap((i) => cells(i, s.studentId)), ca == null ? null : Number(formatCa(ca)), ...exams.flatMap((i) => cells(i, s.studentId))];
    }),
  };
  return xlsxResponse(payload, `${group.id}-marks.xlsx`);
}
