import { auth } from "@clerk/nextjs/server";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { getRosterWithMarks, type RosterMarkRow } from "@/lib/assess-store";
import { db } from "@/lib/db";
import { describeFinal, OUTCOMES } from "@/lib/final-mark";
import { isCourseTeacher } from "@/lib/user-roles";
import { xlsxResponse } from "@/lib/xlsx-table";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const jsonError = (error: string, status: number) => Response.json({ error }, { status });

// ?courseId=&format=xlsx            everyone, with CA, exam, final mark and result
// ?courseId=&format=pdf[&names=1]   the pass list, by student number
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const params = new URL(request.url).searchParams;
  const courseId = Number(params.get("courseId"));
  if (!courseId || !(await isCourseTeacher(userId, courseId))) return jsonError("Teacher access required.", 403);
  const { rows, final, rule } = await getRosterWithMarks(null, courseId);
  if (!final) return jsonError("Set how the final mark is worked out first.", 400);
  const course = (await db.query(`SELECT code, title, period FROM wiserfiles_courses WHERE id = $1`, [courseId])).rows[0];
  const title = [course.code, course.title, course.period].filter(Boolean).join(", ");
  const file = [course.code, course.period].filter(Boolean).join("-").replace(/[^\w]+/g, "-");

  // A student in two groups is on the list once.
  const seen = new Set<string>();
  const once = rows.filter((r) => { const key = r.studentId.trim() || r.userId; if (seen.has(key)) return false; seen.add(key); return true; });
  if (params.get("format") !== "pdf") {
    return xlsxResponse({
      title: `${title}: final marks`,
      headers: ["No.", "Student number", "Surname", "Name", "Programme", "Group", "CA (%)", "Exam (%)", "Final (%)", "Result"],
      rows: once.map((r, i) => [i + 1, r.studentId, r.surname, r.name, r.programme, r.group, r.final?.ca ?? null, r.final?.exam ?? null, r.final?.final ?? null, r.final ? OUTCOMES[r.final.outcome] : ""]),
    }, `${file}-final-marks.xlsx`);
  }
  const passed = once.filter((r) => r.final?.outcome === "pass").sort((a, b) => a.studentId.localeCompare(b.studentId, "en", { numeric: true }));
  const waiting = once.filter((r) => r.final?.outcome === "waiting").length;
  const bytes = await passList(title, describeFinal(final, rule.needed), passed, once.length, waiting, params.get("names") === "1");
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file}-pass-list.pdf"`, "Cache-Control": "no-store" },
  });
}

/** For the notice board: portrait A4, in columns, without anybody's marks. */
async function passList(title: string, how: string, passed: RosterMarkRow[], total: number, waiting: number, names: boolean) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [W, H, M, ROW] = [595, 842, 50, 17];
  const ink = rgb(0.11, 0.17, 0.29), soft = rgb(0.33, 0.38, 0.48);
  // The built-in fonts only know Western letters. Others lose their accent, or become "?".
  const plain = (f: PDFFont, text: string) => [...text].map((c) => { for (const x of [c, c.normalize("NFD")[0]]) { try { f.encodeText(x); return x; } catch { /* not in this font */ } } return "?"; }).join("");
  const fit = (f: PDFFont, text: string, size: number, width: number) => {
    let t = plain(f, text);
    if (f.widthOfTextAtSize(t, size) <= width) return t;
    while (t && f.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
    return `${t}...`;
  };
  const wrap = (text: string, size: number) => {
    const lines = [""];
    for (const word of plain(font, text).split(" ")) {
      const next = `${lines.at(-1)} ${word}`.trim();
      if (font.widthOfTextAtSize(next, size) > W - 2 * M) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    return lines;
  };
  const across = names ? 2 : 4;
  const colW = (W - 2 * M) / across;
  let page = pdf.addPage([W, H]);
  let y = H - M - 14;
  page.drawText(fit(bold, title, 17, W - 2 * M), { x: M, y, size: 17, font: bold, color: ink });
  y -= 24;
  page.drawText("Students who passed", { x: M, y, size: 13, font: bold, color: ink });
  y -= 18;
  const count = `${passed.length} of ${total} student${total === 1 ? "" : "s"}.${waiting ? ` ${waiting} ${waiting === 1 ? "has" : "have"} no exam mark yet, so this list is not complete.` : ""} Printed ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`;
  for (const line of [...wrap(count, 10), ...wrap(how, 10)]) { page.drawText(line, { x: M, y, size: 10, font, color: soft }); y -= 14; }
  y -= 12;
  // Down each column first, the way people look for a number.
  for (let at = 0; at < passed.length; ) {
    const room = Math.floor((y - M) / ROW);
    const here = passed.slice(at, at + room * across);
    const tall = Math.ceil(here.length / across);
    here.forEach((r, i) => {
      const x = M + Math.floor(i / tall) * colW, top = y - (i % tall) * ROW;
      page.drawText(fit(bold, r.studentId, 11, names ? 74 : colW - 10), { x, y: top, size: 11, font: names ? bold : font, color: ink });
      if (names) page.drawText(fit(font, `${r.surname}, ${r.name}`, 9.5, colW - 88), { x: x + 80, y: top, size: 9.5, font, color: ink });
    });
    at += here.length;
    if (at < passed.length) { page = pdf.addPage([W, H]); y = H - M - 14; }
  }
  if (!passed.length) page.drawText("Nobody yet.", { x: M, y, size: 11, font, color: ink });
  return pdf.save();
}
