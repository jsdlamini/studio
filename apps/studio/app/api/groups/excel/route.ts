import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { auth } from "@clerk/nextjs/server";
import { getUserRole, isCourseTeacher } from "@/lib/user-roles";
import { getGroupCourseId, getGroupRecord } from "@/lib/groups-store";
import { buildMarksSheetTable, getRosterWithMarks, type RosterColumn, type RosterMarkRow } from "@/lib/assess-store";
import { formatCa, toPercent } from "@/lib/assessment-ca";
import { db } from "@/lib/db";

const execFileAsync = promisify(execFile);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SheetPayload = {
  title?: string;
  headers: string[];
  rows: (string | number)[][];
};

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required." }, { status: 401 });

  const url = new URL(request.url);
  const groupId = url.searchParams.get("group") || "";
  const courseIdRaw = url.searchParams.get("courseId");
  const courseId = courseIdRaw ? Number(courseIdRaw) : null;
  const all = groupId === "all";

  if ((await getUserRole(userId)) !== "admin") {
    const owner = all ? courseId : await getGroupCourseId(groupId);
    if (!owner || !(await isCourseTeacher(userId, owner))) {
      return Response.json({ error: "Only this course's lecturer can download the roster." }, { status: 403 });
    }
  }

  let filename: string;
  let payload: SheetPayload;

  if (all) {
    const data = await getRosterWithMarks(null, courseId);
    const course = courseId != null
      ? (await db.query(`SELECT code, title, period FROM wiserfiles_courses WHERE id = $1`, [courseId])).rows[0] as { code: string; title: string; period: string } | undefined
      : undefined;
    const title = course
      ? `${course.code} — ${course.title}${course.period ? ` — ${course.period}` : ""} — Assessment Marks Sheet`
      : "Assessment Marks Sheet";
    filename = course ? `${[course.code, course.period.replace(/[^\w]+/g, "-")].filter(Boolean).join("-")}-assessment-marks-sheet.xlsx` : "assessment-marks-sheet.xlsx";
    payload = buildMarksSheet(title, data);
  } else {
    const group = await getGroupRecord(groupId);
    if (!group) return Response.json({ error: "Unknown group." }, { status: 404 });
    const data = await getRosterWithMarks(groupId);
    filename = `${group.id}-roster.xlsx`;
    payload = buildRoster(data);
  }

  const dir = await mkdtemp(join(tmpdir(), "roster-export-"));
  const jsonPath = join(dir, "data.json");
  const xlsxPath = join(dir, "roster.xlsx");

  try {
    await writeFile(jsonPath, JSON.stringify(payload), "utf8");
    await execFileAsync("python3", [join(process.cwd(), "scripts", "roster-export.py"), jsonPath, xlsxPath], {
      maxBuffer: 16 * 1024 * 1024,
    });
    const bytes = await readFile(xlsxPath);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error("[roster-export] failed:", error);
    return Response.json({ error: "Could not build the spreadsheet." }, { status: 500 });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => { /* best-effort cleanup */ });
  }
}

/** Signable whole-course marks sheet: No., Programme, ID, Last name, First
 *  name, the marks with their percentages, CA, exam, then empty Signature. */
function buildMarksSheet(
  title: string,
  data: { columns: RosterColumn[]; rows: RosterMarkRow[] }
): SheetPayload {
  const table = buildMarksSheetTable(data);
  return { title, headers: table.headers, rows: table.rows };
}

function buildRoster(data: { columns: RosterColumn[]; rows: RosterMarkRow[] }): SheetPayload {
  const headers = ["Group", "Student ID", "Name", "Surname", "Programme", ...data.columns.flatMap((c) => (c.maxMarks === 100 ? [`${c.title} (%)`] : [`${c.title} (out of ${c.maxMarks})`, `${c.title} (%)`]))];
  const rows = data.rows.map((r) => [
    r.group,
    r.studentId,
    r.name,
    r.surname,
    r.programme,
    ...r.scores.flatMap((score, i) => (data.columns[i].maxMarks === 100 ? [score] : [score, Number(formatCa(toPercent(score, data.columns[i].maxMarks) as number))])),
  ]);
  return { headers, rows };
}
