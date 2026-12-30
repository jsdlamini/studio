import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { auth } from "@clerk/nextjs/server";
import { getUserRole, isCourseTeacher } from "@/lib/user-roles";
import { getGroupRecord, listAssignedStaffGroupIds, getGroupCourseId } from "@/lib/groups-store";
import { getAssessment } from "@/lib/assess-store";
import { formatCa, toPercent, workOutCa } from "@/lib/assessment-ca";

const execFileAsync = promisify(execFile);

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
  const dir = await mkdtemp(join(tmpdir(), "assess-export-"));
  const jsonPath = join(dir, "data.json");
  const xlsxPath = join(dir, "marks.xlsx");

  try {
    await writeFile(jsonPath, JSON.stringify(payload), "utf8");
    await execFileAsync("python3", [join(process.cwd(), "scripts", "roster-export.py"), jsonPath, xlsxPath], {
      maxBuffer: 16 * 1024 * 1024,
    });
    const bytes = await readFile(xlsxPath);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${group.id}-marks.xlsx"`,
      },
    });
  } catch (error) {
    console.error("[assess-export] failed:", error);
    return Response.json({ error: "Could not build the spreadsheet." }, { status: 500 });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => { /* best-effort cleanup */ });
  }
}
