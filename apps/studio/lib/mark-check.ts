// Checks that keep a wrong mark out of the sheet. Shared by the screen, which
// warns while the lecturer types, and the server, which has the last word.
import { showScore, toPercent, workOutCa, type AssessKind, type CaRule } from "@/lib/assessment-ca";

export type MarkStudent = { userId: string; name: string; surname: string; studentId: string; programme: string; group?: string; groupId?: string };
export type MarkItem = { id: number; kind: AssessKind; order: number; title: string; maxMarks: number; cap: number | null; share: number };
export type Mark = { itemId: number; studentId: string; score: number | null; absent?: boolean };
export type Entry = { score: number | null; absent: boolean };

export const NO_MARK: Entry = { score: null, absent: false };
export const sameEntry = (a: Entry, b: Entry) => a.score === b.score && a.absent === b.absent;
export const showEntry = (e: Entry) => (e.absent ? "Absent" : e.score == null ? "" : String(e.score));
/** With the percentage behind it, where it is read and not typed. */
export const readEntry = (e: Entry, maxMarks: number) => (e.score == null ? showEntry(e) : showScore(e.score, maxMarks));

/** Why this can't be a mark, or null when it can. */
export function markProblem(score: number, maxMarks: number): string | null {
  if (!Number.isFinite(score)) return "Type a number.";
  if (score < 0) return "A mark can't be below 0.";
  if (score > maxMarks) return `${score} is above ${maxMarks}.`;
  if (Math.abs(score * 100 - Math.round(score * 100)) > 1e-6) return "Use at most two decimals.";
  return null;
}

/** Reads what was typed or pasted: 7, 7.5, 7,5, 82%, absent, or nothing. */
export function readMark(text: string, maxMarks: number): { entry: Entry } | { problem: string } {
  const t = text.trim();
  if (!t || t === "-") return { entry: NO_MARK };
  if (/^(a|ab|abs|absent)\.?$/i.test(t)) return { entry: { score: null, absent: true } };
  const percent = t.endsWith("%");
  if (percent && maxMarks !== 100) return { problem: `Type the mark out of ${maxMarks}, not a percentage.` };
  const number = (percent ? t.slice(0, -1).trim() : t).replace(",", ".");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(number)) return { problem: "Type a number." };
  const score = Number(number);
  const problem = markProblem(score, maxMarks);
  return problem ? { problem } : { entry: { score, absent: false } };
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const cleanId = (s: string) => s.trim().toLowerCase().replace(/^'/, "").replace(/\s+/g, "").replace(/\.0$/, "");

/** Students that fit part of a number or a name. Numbers match from the end
 *  first, because classmates' numbers usually start the same. */
export function findStudents<T extends MarkStudent>(students: T[], query: string): T[] {
  const q = query.trim();
  if (!q) return [];
  if (/\d/.test(q)) {
    const id = cleanId(q);
    const exact = students.filter((s) => cleanId(s.studentId) === id);
    if (exact.length) return exact;
    const ending = students.filter((s) => cleanId(s.studentId).endsWith(id));
    return ending.length ? ending : students.filter((s) => cleanId(s.studentId).includes(id));
  }
  const words = fold(q).split(" ").filter(Boolean);
  if (!words.length) return [];
  const fits = (test: (part: string, word: string) => boolean) =>
    students.filter((s) => {
      const parts = fold(`${s.name} ${s.surname}`).split(" ");
      return words.every((w) => parts.some((p) => test(p, w)));
    });
  const starting = fits((p, w) => p.startsWith(w));
  return starting.length ? starting : fits((p, w) => p.includes(w));
}

/** The table's search: as above, and also a programme or a group. Keeps the
 *  order of the list. */
export function filterStudents<T extends MarkStudent>(students: T[], query: string): T[] {
  const q = fold(query);
  if (!q) return students;
  const found = new Set(findStudents(students, query));
  return students.filter((s) => found.has(s) || fold(s.group ?? "") === q || ` ${fold(s.programme)}`.includes(` ${q}`));
}

const FAR = 35;

/** A mark far from the student's others, with a likely slip when there is one. */
export function unusualMark(score: number, maxMarks: number, others: number[]): { usual: number; meant: number | null } | null {
  if (others.length < 2) return null;
  const sorted = [...others].sort((a, b) => a - b);
  const usualPercent = middle(sorted);
  const percent = toPercent(score, maxMarks) as number;
  if (Math.abs(percent - usualPercent) < FAR) return null;
  const usual = Math.round((usualPercent * maxMarks) / 100);
  const near = (n: number) => n >= 0 && n <= maxMarks && Math.abs((n * 100) / maxMarks - usualPercent) <= 15;
  // A missing last digit, or two digits the wrong way round.
  const tries = [score * 10, Number(String(score).split("").reverse().join(""))];
  return { usual, meant: Number.isInteger(score) && score > 0 ? tries.find((n) => n !== score && near(n)) ?? null : null };
}

export type Sheet = { students: MarkStudent[]; items: MarkItem[]; marks: Mark[]; rule: CaRule };

const middle = (sorted: number[]) => {
  const mid = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** The middle mark of each item, in percent, once five are in. */
const typical = new WeakMap<Sheet, Map<number, number>>();
function typicalPercents(sheet: Sheet): Map<number, number> {
  let found = typical.get(sheet);
  if (!found) {
    const max = new Map(sheet.items.map((i) => [i.id, i.maxMarks]));
    const all = new Map<number, number[]>();
    for (const m of sheet.marks) {
      const percent = max.has(m.itemId) ? toPercent(m.score, max.get(m.itemId) as number) : null;
      if (percent != null) all.set(m.itemId, [...(all.get(m.itemId) ?? []), percent]);
    }
    found = new Map([...all].filter(([, v]) => v.length >= 5).map(([id, v]) => [id, middle(v.sort((a, b) => a - b))]));
    typical.set(sheet, found);
  }
  return found;
}

/** The student's other marks as percentages, exams left out. `moved` puts each
 *  where it would be on this item, by how the class did in both: a class often
 *  does better in practicals than in tests. */
function otherPercents(sheet: Sheet, studentId: string, exceptItem: number): { plain: number[]; moved: number[] } {
  const items = new Map(sheet.items.filter((i) => i.kind !== "exam").map((i) => [i.id, i.maxMarks]));
  const usual = typicalPercents(sheet);
  const here = usual.get(exceptItem);
  const out = { plain: [] as number[], moved: [] as number[] };
  for (const m of sheet.marks) {
    const max = items.get(m.itemId);
    if (m.studentId !== studentId || m.itemId === exceptItem || m.score == null || !max) continue;
    const there = usual.get(m.itemId);
    const percent = toPercent(m.score, max) as number;
    out.plain.push(percent);
    out.moved.push(Math.max(0, Math.min(100, percent + (here != null && there != null ? here - there : 0))));
  }
  return out;
}

/** unusualMark for a student in this sheet. Only when it is far off both ways,
 *  as it is and by how the class did, so that few good marks are questioned. */
export function unusualFor(sheet: Sheet, studentId: string, item: MarkItem, score: number): ReturnType<typeof unusualMark> {
  const others = otherPercents(sheet, studentId, item.id);
  return unusualMark(score, item.maxMarks, others.plain) && unusualMark(score, item.maxMarks, others.moved);
}

export type Doubt = { student: MarkStudent; item: MarkItem; score: number; reason: string; meant: number | null; impossible: boolean };

/** Saved marks that look wrong. Impossible ones come first. */
export function doubtfulMarks(sheet: Sheet): Doubt[] {
  const students = new Map(sheet.students.map((s) => [s.studentId, s]));
  const items = new Map(sheet.items.map((i) => [i.id, i]));
  // When "out of" is wrong, the marks are fine: don't suggest changing them.
  const wrongMax = new Set(doubtfulMaximums(sheet).map((d) => d.item.id));
  const out: Doubt[] = [];
  for (const m of sheet.marks) {
    const student = students.get(m.studentId);
    const item = items.get(m.itemId);
    if (!student || !item || m.score == null) continue;
    const wrong = markProblem(m.score, item.maxMarks);
    if (wrong) {
      out.push({ student, item, score: m.score, reason: wrong, meant: null, impossible: true });
      continue;
    }
    if (wrongMax.has(item.id)) continue;
    const odd = unusualFor(sheet, m.studentId, item, m.score);
    if (odd) out.push({ student, item, score: m.score, reason: `Going by their other marks, about ${item.maxMarks === 100 ? `${odd.usual}%` : `${odd.usual} out of ${item.maxMarks}`} would be usual.`, meant: odd.meant, impossible: false });
  }
  return out.sort((a, b) => Number(b.impossible) - Number(a.impossible));
}

/** Items where every mark is so low that "out of" is probably wrong. */
export function doubtfulMaximums(sheet: Sheet): { item: MarkItem; highest: number }[] {
  return sheet.items.flatMap((item) => {
    const scores = sheet.marks.flatMap((m) => (m.itemId === item.id && m.score != null ? [m.score] : []));
    const highest = Math.max(0, ...scores);
    return scores.length >= 5 && highest > 0 && highest <= item.maxMarks / 4 ? [{ item, highest }] : [];
  });
}

/** Students without a mark, for each item that most of the class already has. */
export function missingMarks(sheet: Sheet): { item: MarkItem; students: MarkStudent[] }[] {
  return sheet.items.flatMap((item) => {
    const done = new Set(sheet.marks.filter((m) => m.itemId === item.id && (m.score != null || m.absent)).map((m) => m.studentId));
    const students = sheet.students.filter((s) => !done.has(s.studentId));
    return students.length && students.length < sheet.students.length / 2 ? [{ item, students }] : [];
  });
}

/** What nobody has a mark for yet, while other work has marks. Until then it
 *  pulls every CA down, if blanks count as zero. */
export function untouchedItems(sheet: Sheet): MarkItem[] {
  if (sheet.rule.blanks !== "zero") return [];
  const marked = new Set(sheet.marks.filter((m) => m.score != null || m.absent).map((m) => m.itemId));
  const counting = sheet.items.filter((i) => i.kind !== "exam");
  if (!counting.some((i) => marked.has(i.id))) return [];
  return counting.filter((item) => {
    if (marked.has(item.id)) return false;
    if (sheet.rule.method === "total") return true;
    if (sheet.rule.method === "each") return item.share > 0;
    const part = sheet.rule.parts.find((p) => p.kind === item.kind);
    if (!part?.weight) return false;
    const same = counting.filter((i) => i.kind === item.kind);
    const done = same.filter((i) => marked.has(i.id)).length;
    // Enough others are marked, so this blank is one of those left out.
    return done < (part.take === "best" ? part.count : part.take === "drop" ? same.length - part.count : same.length);
  });
}

/** CA over the work marked so far. A test or practical without a mark yet is
 *  left out, and an absence counts as zero. Null before the first mark. */
export function averageSoFar(sheet: Sheet, studentId: string): number | null {
  const mine = new Map(sheet.marks.filter((m) => m.studentId === studentId).map((m) => [m.itemId, m]));
  return workOutCa(sheet.items, (i) => mine.get(i.id), { ...sheet.rule, blanks: "skip" }).ca;
}

// ── A list pasted from a spreadsheet ────────────────────────────────

export type PastedGrid = { rows: string[][]; header: string[] | null; idColumn: number | null; markColumns: { index: number; label: string }[]; markColumn: number | null };

/** Splits the text into columns and works out which hold the numbers and marks. */
export function readPaste(text: string, students: MarkStudent[], itemTitle: string): PastedGrid {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  const by = lines.some((l) => l.includes("\t")) ? "\t" : lines.some((l) => l.includes(";")) ? ";" : ",";
  let rows = lines.map((l) => {
    const cells = l.split(by).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
    // "202304417 72": no separator at all.
    return cells.length === 1 ? cells[0].split(/\s+/) : cells;
  });
  const width = Math.max(0, ...rows.map((r) => r.length));
  const ids = new Set(students.map((s) => cleanId(s.studentId)));
  const columns = Array.from({ length: width }, (_, i) => i);
  const hits = columns.map((c) => rows.filter((r) => ids.has(cleanId(r[c] ?? ""))).length);
  const best = Math.max(0, ...hits);
  const idColumn = best ? hits.indexOf(best) : null;
  const isMark = (s: string) => /^-?\d{1,4}([.,]\d+)?%?$/.test(s) || /^(ab|abs|absent)$/i.test(s);
  // A first row without a student number or a mark is the heading.
  const first = rows[0] ?? [];
  const header = rows.length > 1 && !first.some((c, i) => i !== idColumn && isMark(c)) && !(idColumn != null && ids.has(cleanId(first[idColumn] ?? ""))) ? first : null;
  if (header) rows = rows.slice(1);
  const markColumns = columns
    .filter((c) => c !== idColumn && rows.some((r) => isMark(r[c] ?? "")) && rows.every((r) => !(r[c] ?? "") || r[c] === "-" || isMark(r[c]) || !/[a-z]{4}/i.test(r[c])))
    // 1, 2, 3 … down the side numbers the rows.
    .filter((c) => !(c < (idColumn ?? 0) && rows.every((r, i) => Number(r[c]) === i + Number(rows[0][c]))))
    .map((index) => ({ index, label: header?.[index] || `Column ${index + 1}` }));
  const named = markColumns.find((c) => fold(c.label) === fold(itemTitle));
  return { rows, header, idColumn, markColumns, markColumn: (named ?? markColumns.at(-1))?.index ?? null };
}

export type PastedRow = {
  key: number;
  source: string;
  student: MarkStudent | null;
  text: string;
  entry: Entry | null;
  /** Why it can't be saved. */
  problem: string | null;
  before: Entry;
  status: "ready" | "same" | "empty" | "problem";
};

/** Matches each row to a student and checks its mark. `fixes` holds what the
 *  lecturer changed on screen, by row. */
export function checkPaste(grid: PastedGrid, sheet: Pick<Sheet, "students" | "marks">, item: MarkItem, fixes: Record<number, { studentId?: string; text?: string }> = {}): PastedRow[] {
  const byId = new Map(sheet.students.map((s) => [cleanId(s.studentId), s]));
  const rows = grid.rows.map((cells, key): PastedRow => {
    const fix = fixes[key] ?? {};
    const text = fix.text ?? (grid.markColumn == null ? "" : cells[grid.markColumn] ?? "");
    const marks = new Set(grid.markColumns.map((c) => c.index));
    const source = cells.filter((c, i) => c && !marks.has(i) && !(grid.idColumn != null && i < grid.idColumn && /^\d{1,3}$/.test(c))).join(" ") || cells.join(" ");
    let student: MarkStudent | null = null;
    if (fix.studentId) student = byId.get(cleanId(fix.studentId)) ?? null;
    else if (grid.idColumn != null) student = byId.get(cleanId(cells[grid.idColumn] ?? "")) ?? null;
    else {
      // Only names: accept one that fits a single student exactly.
      const words = fold(source).split(" ").sort().join(" ");
      const fits = sheet.students.filter((s) => fold(`${s.name} ${s.surname}`).split(" ").sort().join(" ") === words);
      if (fits.length === 1) student = fits[0];
    }
    const old = student ? sheet.marks.find((m) => m.itemId === item.id && m.studentId === student.studentId) : undefined;
    const before: Entry = old ? { score: old.score, absent: old.absent === true } : NO_MARK;
    const read = readMark(text, item.maxMarks);
    const base = { key, source, student, text, before };
    if (!student) return { ...base, entry: null, problem: "Not in this class", status: "problem" };
    if ("problem" in read) return { ...base, entry: null, problem: read.problem, status: "problem" };
    if (sameEntry(read.entry, NO_MARK)) return { ...base, entry: null, problem: null, status: "empty" };
    return { ...base, entry: read.entry, problem: null, status: sameEntry(read.entry, before) ? "same" : "ready" };
  });
  // The same student twice with different marks: neither is safe to pick.
  const seen = new Map<string, PastedRow[]>();
  for (const r of rows) if (r.student && r.entry) seen.set(r.student.studentId, [...(seen.get(r.student.studentId) ?? []), r]);
  for (const same of seen.values()) {
    if (same.some((r) => !sameEntry(r.entry as Entry, same[0].entry as Entry))) {
      for (const r of same) Object.assign(r, { status: "problem", problem: "In the list twice with different marks" });
    }
  }
  return rows;
}
