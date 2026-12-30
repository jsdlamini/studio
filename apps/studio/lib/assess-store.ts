import type { PoolClient } from "pg";
import { db, ensureMigrated, inTransaction } from "@/lib/db";
import { DEFAULT_SESSION_COUNT, DEFAULT_TEST_COUNT, DEFAULT_EXAM_COUNT } from "@/lib/groups";
import {
  getStudentMarksVisibility,
  isCaVisible,
  isExamVisible,
  isSessionVisible,
  isTest3CappedVisible,
} from "@/lib/student-marks-visibility";
import {
  byKind, countedPercent, DEFAULT_RULE, defaultCap, describeRule, formatCa, isKind, KIND_NAMES, KINDS, MAX_OUT_OF, readRule, schemeProblem, showScore, toPercent, workOutCa,
  type AssessKind, type CaRule, type SchemeItem,
} from "@/lib/assessment-ca";
import { describeFinal, finalProblem, OUTCOMES, readFinalRule, workOutFinal, type FinalMark, type FinalRule } from "@/lib/final-mark";
import { markProblem, type MarkItem } from "@/lib/mark-check";
import { getAssessmentWindows, isAssessmentLockedFor } from "@/lib/assessment-windows";

export type AssessStudent = {
  userId: string;
  name: string;
  surname: string;
  studentId: string;
  programme: string;
};

export type AssessMark = { itemId: number; studentId: string; score: number | null; absent?: boolean };

export type SaveResult = { ok: true } | { ok: false; error: string };

/** Assessment rows are keyed by the student number (marks use `student_id`),
 *  so a duplicate membership — the same student number joined under a second
 *  account, or a group switch whose cleanup never ran — must never render the
 *  same student twice. Keep the first row per student number, falling back to
 *  the account id for rows with an empty student number. */
function uniqueStudents<T extends { studentId: string; userId: string }>(students: T[]): T[] {
  const seen = new Set<string>();
  return students.filter((st) => {
    const key = st.studentId.trim() ? `sid:${st.studentId}` : `uid:${st.userId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const KIND_BASE: Record<AssessKind, number> = {
  practical: 1000,
  test: 2000,
  exam: 3000,
  quiz: 4000,
  assignment: 5000,
  project: 6000,
};

/** Whole-class views share columns across groups, so each column is addressed
 *  by a deterministic virtual id (kind + sort_order) rather than a per-group
 *  session id. Saving resolves these back to each student's own group's session. */
export function encodeClassItemId(kind: AssessKind, order: number): number {
  return KIND_BASE[kind] + order;
}

export function decodeClassItemId(id: number): { kind: AssessKind; order: number } {
  const kind = KINDS.find((k) => id >= KIND_BASE[k] && id < KIND_BASE[k] + 1000) ?? "practical";
  return { kind, order: id - KIND_BASE[kind] };
}

// ── How a course assesses ───────────────────────────────────────────

/** What a teacher set up. Kept on the course, so that a group made later gets
 *  the same practicals and tests. Null until somebody saves a setup. */
type SavedScheme = { version: number; items: SchemeItem[]; rule: CaRule };

function readSaved(value: unknown): SavedScheme | null {
  const v = value as Partial<SavedScheme> | null | undefined;
  const rule = readRule(v?.rule);
  if (!v || !rule || !Array.isArray(v.items)) return null;
  return { version: Number(v.version) || 0, rule, items: v.items.filter((i) => isKind(i?.kind) && Number.isInteger(i.order)) };
}

type Queryable = PoolClient | typeof db;

async function savedScheme(courseId: number | null, on: Queryable = db, lock = false): Promise<SavedScheme | null> {
  if (courseId == null) return null;
  const r = await on.query(`SELECT assessment_scheme FROM wiserfiles_courses WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [courseId]);
  return readSaved(r.rows[0]?.assessment_scheme);
}

/** How the final mark is worked out. Null until the teacher sets it. */
export async function getFinalRule(courseId: number | null): Promise<FinalRule | null> {
  if (courseId == null) return null;
  return readFinalRule((await db.query(`SELECT final_rule FROM wiserfiles_courses WHERE id = $1`, [courseId])).rows[0]?.final_rule);
}

/** Sets it, or with null goes back to not having one. No mark is changed. */
export async function saveFinalRule(courseId: number, rule: FinalRule | null): Promise<SaveResult> {
  await ensureMigrated();
  const wrong = rule && finalProblem(rule);
  if (wrong) return { ok: false, error: wrong };
  await db.query(`UPDATE wiserfiles_courses SET final_rule = $2 WHERE id = $1`, [courseId, rule && JSON.stringify(rule)]);
  return { ok: true };
}

/** What counts, and how much, for one practical or test. */
function counting(saved: SavedScheme | null, kind: AssessKind, order: number): Pick<SchemeItem, "cap" | "share"> {
  if (!saved) return { cap: defaultCap(kind, order), share: 0 };
  const item = saved.items.find((i) => i.kind === kind && i.order === order);
  return { cap: item?.cap ?? null, share: item?.share ?? 0 };
}

/** Gives a group the practicals and tests it does not have yet. Never removes
 *  one: only saving a setup does that, after asking about its marks. */
async function ensureItems(groupId: string): Promise<{ courseId: number | null; saved: SavedScheme | null }> {
  await ensureMigrated();
  const g = await db.query(
    `SELECT course_id, session_count, test_count, exam_count FROM wiserfiles_groups WHERE id = $1`,
    [groupId]
  );
  const courseId = (g.rows[0]?.course_id as number | null | undefined) ?? null;
  const saved = await savedScheme(courseId);
  const existing = await db.query(
    `SELECT id, kind, sort_order FROM wiserfiles_group_sessions WHERE group_id = $1 ORDER BY kind ASC, sort_order ASC, id ASC`,
    [groupId]
  );

  if (saved) {
    const has = new Set(existing.rows.map((x) => `${x.kind}:${x.sort_order}`));
    for (const i of saved.items) if (!has.has(`${i.kind}:${i.order}`)) await addItem(db, groupId, i);
    return { courseId, saved };
  }

  const counts = {
    practical: (g.rows[0]?.session_count as number | undefined) ?? DEFAULT_SESSION_COUNT,
    test: (g.rows[0]?.test_count as number | undefined) ?? DEFAULT_TEST_COUNT,
    exam: (g.rows[0]?.exam_count as number | undefined) ?? DEFAULT_EXAM_COUNT,
  };
  for (const kind of ["practical", "test", "exam"] as const) {
    for (let i = existing.rows.filter((x) => x.kind === kind).length + 1; i <= counts[kind]; i++) {
      await db.query(
        // Out of the same number as this item in the course's other groups.
        `INSERT INTO wiserfiles_group_sessions (group_id, kind, title, sort_order, max_marks, max_set)
         SELECT $1, $2, $3, $4, COALESCE(MAX(s.max_marks), $5), COUNT(s.id) > 0 OR $5 <> 100
         FROM wiserfiles_group_sessions s
         JOIN wiserfiles_groups g ON g.id = s.group_id
         WHERE s.max_set AND s.kind = $2 AND s.sort_order = $4
           AND g.course_id = (SELECT course_id FROM wiserfiles_groups WHERE id = $1)`,
        [groupId, kind, `${KIND_NAMES[kind].one} ${i}`, i, KIND_NAMES[kind].maxMarks]
      );
    }
  }
  return { courseId, saved };
}

const addItem = (on: Queryable, groupId: string, i: SchemeItem) =>
  on.query(
    `INSERT INTO wiserfiles_group_sessions (group_id, kind, title, sort_order, max_marks, max_set) VALUES ($1, $2, $3, $4, $5, TRUE)`,
    [groupId, i.kind, i.title, i.order, i.maxMarks]
  );

export async function getAssessment(groupId: string) {
  const { courseId, saved } = await ensureItems(groupId);

  const members = await db.query(
    `SELECT user_id, name, surname, student_id, programme
     FROM wiserfiles_group_members
     WHERE group_id = $1
     ORDER BY joined_at ASC`,
    [groupId]
  );
  const items = await db.query(
    `SELECT id, kind, sort_order, title, max_marks
     FROM wiserfiles_group_sessions
     WHERE group_id = $1
     ORDER BY kind ASC, sort_order ASC, id ASC`,
    [groupId]
  );
  const marks = await db.query(
    `SELECT m.session_id, m.student_id, m.score, m.absent
     FROM wiserfiles_assessment_marks m
     JOIN wiserfiles_group_sessions s ON s.id = m.session_id
     WHERE s.group_id = $1`,
    [groupId]
  );

  const itemRows: MarkItem[] = items.rows.filter((x) => isKind(x.kind)).map((x) => ({
    id: x.id as number,
    kind: x.kind as AssessKind,
    order: x.sort_order as number,
    title: x.title as string,
    maxMarks: x.max_marks as number,
    ...counting(saved, x.kind as AssessKind, x.sort_order as number),
  })).sort(byKind);
  const windows = await getAssessmentWindows();
  const lockedItemIds = itemRows.filter((i) => isAssessmentLockedFor(windows, i.kind, i.order)).map((i) => i.id);

  return {
    students: uniqueStudents(
      members.rows.map((x) => ({
        userId: x.user_id as string,
        name: x.name as string,
        surname: x.surname as string,
        studentId: x.student_id as string,
        programme: x.programme as string,
      })) as AssessStudent[]
    ),
    items: itemRows,
    rule: saved?.rule ?? DEFAULT_RULE,
    final: await getFinalRule(courseId),
    schemeVersion: saved?.version ?? 0,
    marks: marks.rows.map((x) => ({
      itemId: x.session_id as number,
      studentId: x.student_id as string,
      score: x.score == null ? null : Number(x.score),
      ...(x.absent ? { absent: true } : {}),
    })) as AssessMark[],
    lockedItemIds,
  };
}

/** Whole-class assessment for one course: every student across the course's
 *  groups, ordered group → surname → name, with shared columns whose virtual
 *  ids resolve per student. */
export async function getAssessmentForClass(courseId: number) {
  await ensureMigrated();
  const saved = await savedScheme(courseId);

  // Ensure every group in the course has its session items so the shared
  // columns line up.
  const groups = await db.query(
    `SELECT id FROM wiserfiles_groups WHERE course_id = $1 ORDER BY sort_order ASC, id ASC`,
    [courseId]
  );
  for (const g of groups.rows) {
    await ensureItems(g.id as string);
  }

  const members = await db.query(
    `SELECT m.user_id, m.name, m.surname, m.student_id, m.programme, m.group_id, g.name AS group_name
     FROM wiserfiles_group_members m
     JOIN wiserfiles_groups g ON g.id = m.group_id
     WHERE g.course_id = $1
     ORDER BY g.sort_order ASC, LOWER(m.surname) ASC, LOWER(m.name) ASC`,
    [courseId]
  );

  const cols = await db.query(
    `SELECT s.kind, s.sort_order, MAX(s.title) AS title, MAX(s.max_marks) AS max_marks
     FROM wiserfiles_group_sessions s
     JOIN wiserfiles_groups g ON g.id = s.group_id
     WHERE g.course_id = $1
     GROUP BY s.kind, s.sort_order`,
    [courseId]
  );
  const items: MarkItem[] = cols.rows.filter((x) => isKind(x.kind)).map((x) => ({
    id: encodeClassItemId(x.kind as AssessKind, x.sort_order as number),
    kind: x.kind as AssessKind,
    order: x.sort_order as number,
    title: x.title as string,
    maxMarks: x.max_marks as number,
    ...counting(saved, x.kind as AssessKind, x.sort_order as number),
  })).sort(byKind);

  const sessions = await db.query(
    `SELECT s.group_id, s.kind, s.sort_order, s.id
     FROM wiserfiles_group_sessions s
     JOIN wiserfiles_groups g ON g.id = s.group_id
     WHERE g.course_id = $1`,
    [courseId]
  );
  const sessionMeta = new Map<number, { kind: AssessKind; order: number; groupId: string }>();
  for (const x of sessions.rows) {
    sessionMeta.set(x.id as number, { kind: x.kind as AssessKind, order: x.sort_order as number, groupId: x.group_id as string });
  }

  const marks = await db.query(
    `SELECT m.student_id, m.session_id, m.score, m.absent
     FROM wiserfiles_assessment_marks m
     JOIN wiserfiles_group_sessions s ON s.id = m.session_id
     JOIN wiserfiles_groups g ON g.id = s.group_id
     WHERE g.course_id = $1`,
    [courseId]
  );
  // A student who switched still has marks in the group they left. Only the
  // ones in their group now count, and those are the ones that can be edited.
  const groupNow = new Map(members.rows.map((x) => [x.student_id as string, x.group_id as string]));
  const marksOut: AssessMark[] = [];
  for (const x of marks.rows) {
    const meta = sessionMeta.get(x.session_id as number);
    if (!meta || groupNow.get(x.student_id as string) !== meta.groupId) continue;
    const score = x.score == null ? null : Number(x.score);
    if (score == null && !x.absent) continue;
    marksOut.push({
      itemId: encodeClassItemId(meta.kind, meta.order),
      studentId: x.student_id as string,
      score,
      ...(x.absent ? { absent: true } : {}),
    });
  }

  const windows = await getAssessmentWindows();
  const lockedItemIds = items.filter((i) => isAssessmentLockedFor(windows, i.kind, i.order)).map((i) => i.id);

  return {
    students: uniqueStudents(
      members.rows.map((x) => ({
        userId: x.user_id as string,
        name: x.name as string,
        surname: x.surname as string,
        studentId: x.student_id as string,
        programme: x.programme as string,
        group: x.group_name as string,
        groupId: x.group_id as string,
      }))
    ),
    items,
    rule: saved?.rule ?? DEFAULT_RULE,
    final: await getFinalRule(courseId),
    schemeVersion: saved?.version ?? 0,
    marks: marksOut,
    lockedItemIds,
  };
}

type SaveItem = { sessionId: number; kind: AssessKind; order: number; title: string; maxMarks: number };

/** Saves every mark, or none. `itemFor` finds the test or practical a mark
 *  belongs to, and only when the student and the item are the caller's to mark. */
async function saveMarks(marks: AssessMark[], itemFor: (m: AssessMark) => SaveItem | string): Promise<SaveResult> {
  const windows = await getAssessmentWindows();
  const last = new Map<string, { sessionId: number; studentId: string; score: number | null; absent: boolean }>();
  for (const m of marks) {
    const item = itemFor(m);
    if (typeof item === "string") return { ok: false, error: item };
    if (isAssessmentLockedFor(windows, item.kind, item.order)) {
      return { ok: false, error: `${item.title} is closed for editing.` };
    }
    const absent = m.absent === true;
    const wrong = absent || m.score == null ? null : markProblem(m.score, item.maxMarks);
    if (wrong) return { ok: false, error: `${m.studentId}: ${wrong}` };
    last.set(`${item.sessionId}:${m.studentId}`, { sessionId: item.sessionId, studentId: m.studentId, score: absent ? null : m.score ?? null, absent });
  }
  const all = [...last.values()];
  const cleared = all.filter((m) => m.score == null && !m.absent);
  const kept = all.filter((m) => m.score != null || m.absent);
  await inTransaction(async (client) => {
    if (cleared.length) {
      await client.query(
        `DELETE FROM wiserfiles_assessment_marks m USING unnest($1::int[], $2::text[]) AS x(session_id, student_id)
         WHERE m.session_id = x.session_id AND m.student_id = x.student_id`,
        [cleared.map((m) => m.sessionId), cleared.map((m) => m.studentId)]
      );
    }
    if (kept.length) {
      await client.query(
        `INSERT INTO wiserfiles_assessment_marks (session_id, student_id, score, absent)
         SELECT * FROM unnest($1::int[], $2::text[], $3::numeric[], $4::boolean[])
         ON CONFLICT (session_id, student_id) DO UPDATE SET score = EXCLUDED.score, absent = EXCLUDED.absent`,
        [kept.map((m) => m.sessionId), kept.map((m) => m.studentId), kept.map((m) => m.score), kept.map((m) => m.absent)]
      );
    }
  });
  return { ok: true };
}

const saveItem = (x: Record<string, unknown>): SaveItem => ({
  sessionId: x.id as number,
  kind: x.kind as AssessKind,
  order: x.sort_order as number,
  title: x.title as string,
  maxMarks: Number(x.max_marks),
});

export async function saveAssessment(groupId: string, marks: AssessMark[]): Promise<SaveResult> {
  await ensureMigrated();
  const items = await db.query(
    `SELECT id, kind, sort_order, title, max_marks FROM wiserfiles_group_sessions WHERE group_id = $1`,
    [groupId]
  );
  const members = await db.query(`SELECT student_id FROM wiserfiles_group_members WHERE group_id = $1`, [groupId]);
  const byId = new Map(items.rows.map((x) => [x.id as number, saveItem(x)]));
  const students = new Set(members.rows.map((x) => x.student_id as string));
  return saveMarks(marks, (m) => {
    const item = byId.get(m.itemId);
    if (!item) return "That test or practical is not in this group. Open the sheet again.";
    if (!students.has(m.studentId)) return `${m.studentId} is not in this group any more. Open the sheet again.`;
    return item;
  });
}

export async function saveAssessmentForClass(marks: AssessMark[], courseId: number): Promise<SaveResult> {
  await ensureMigrated();

  const members = await db.query(
    `SELECT m.student_id, m.group_id
     FROM wiserfiles_group_members m
     JOIN wiserfiles_groups g ON g.id = m.group_id
     WHERE g.course_id = $1`,
    [courseId]
  );
  const groupByStudent = new Map(members.rows.map((x) => [x.student_id as string, x.group_id as string]));

  const sessions = await db.query(
    `SELECT s.id, s.group_id, s.kind, s.sort_order, s.title, s.max_marks
     FROM wiserfiles_group_sessions s
     JOIN wiserfiles_groups g ON g.id = s.group_id
     WHERE g.course_id = $1`,
    [courseId]
  );
  const byKey = new Map(sessions.rows.map((x) => [`${x.group_id}:${x.kind}:${x.sort_order}`, saveItem(x)]));

  return saveMarks(marks, (m) => {
    const groupId = groupByStudent.get(m.studentId);
    if (!groupId) return `${m.studentId} is not in this class any more. Open the sheet again.`;
    const { kind, order } = decodeClassItemId(m.itemId);
    return byKey.get(`${groupId}:${kind}:${order}`) ?? `${m.studentId} is in a group that does not have this test or practical.`;
  });
}

/** Sets what one test or practical is out of, for every group in the course, so
 *  that a mark means the same in each. Marks already entered stay as they are. */
export async function setMaxMarks(target: { courseId: number | null; groupId: string | null; itemId: number }, maxMarks: number): Promise<SaveResult> {
  await ensureMigrated();
  if (!Number.isInteger(maxMarks) || maxMarks < 1 || maxMarks > MAX_OUT_OF) {
    return { ok: false, error: `Use a whole number from 1 to ${MAX_OUT_OF}.` };
  }
  let item: { kind: AssessKind; order: number };
  if (target.groupId) {
    const r = await db.query(`SELECT kind, sort_order FROM wiserfiles_group_sessions WHERE id = $1 AND group_id = $2`, [target.itemId, target.groupId]);
    if (!r.rows.length) return { ok: false, error: "That test or practical is not in this group. Open the sheet again." };
    item = { kind: r.rows[0].kind as AssessKind, order: r.rows[0].sort_order as number };
  } else {
    item = decodeClassItemId(target.itemId);
  }
  if (isAssessmentLockedFor(await getAssessmentWindows(), item.kind, item.order)) return { ok: false, error: "This is closed for editing." };
  // A group from before courses existed stands alone.
  const scope = target.courseId != null ? "g.course_id = $3" : "g.id = $3";
  const params = [item.kind, item.order, target.courseId ?? target.groupId];
  const over = await db.query(
    `SELECT COUNT(*)::int AS n FROM wiserfiles_assessment_marks m
     JOIN wiserfiles_group_sessions s ON s.id = m.session_id
     JOIN wiserfiles_groups g ON g.id = s.group_id
     JOIN wiserfiles_group_members gm ON gm.group_id = g.id AND gm.student_id = m.student_id
     WHERE s.kind = $1 AND s.sort_order = $2 AND ${scope} AND m.score > $4`,
    [...params, maxMarks]
  );
  const n = Number(over.rows[0].n);
  if (n) return { ok: false, error: `${n} ${n === 1 ? "mark is" : "marks are"} above ${maxMarks}. Correct ${n === 1 ? "it" : "them"} first.` };
  await inTransaction(async (tx) => {
    const saved = await savedScheme(target.courseId, tx, true);
    await tx.query(
      `UPDATE wiserfiles_group_sessions s SET max_marks = $4, max_set = TRUE
       FROM wiserfiles_groups g
       WHERE g.id = s.group_id AND s.kind = $1 AND s.sort_order = $2 AND ${scope}`,
      [...params, maxMarks]
    );
    if (saved) {
      const items = saved.items.map((i) => (i.kind === item.kind && i.order === item.order ? { ...i, maxMarks } : i));
      await tx.query(`UPDATE wiserfiles_courses SET assessment_scheme = $2 WHERE id = $1`, [target.courseId, JSON.stringify({ ...saved, items, version: saved.version + 1 })]);
    }
  });
  return { ok: true };
}

export type SchemeInput = {
  /** The version the teacher was looking at. */
  version: number;
  /** `order` is null for a new one. */
  items: (Omit<SchemeItem, "order"> & { order: number | null })[];
  rule: CaRule;
  /** How many marks the teacher agreed to delete with what they removed. */
  deleteMarks?: number;
};
export type SchemeResult = SaveResult | { ok: false; error: string; removing: { titles: string[]; marks: number } };

/** Reads a setup sent by the screen. Null when it is not one. */
export function readScheme(value: unknown): SchemeInput | null {
  const v = value as Partial<SchemeInput> | null;
  const rule = readRule(v?.rule);
  if (!v || !rule || !Array.isArray(v.items) || v.items.length > 200) return null;
  if (!v.items.every((i) => i && isKind(i.kind) && typeof i.title === "string" && (i.order === null || Number.isInteger(i.order)))) return null;
  return {
    version: Number(v.version) || 0,
    rule,
    deleteMarks: typeof v.deleteMarks === "number" ? v.deleteMarks : undefined,
    items: v.items.map((i) => ({
      kind: i.kind, order: i.order, title: i.title.trim(), maxMarks: Number(i.maxMarks),
      cap: i.cap == null || i.cap === 100 ? null : Number(i.cap), share: Number(i.share) || 0,
    })),
  };
}

/** Saves what a course assesses and how CA is worked out, for all its groups.
 *  No mark is ever changed. Marks are deleted only with the practical or test
 *  they belong to, and only when the teacher agreed to that exact number. */
export async function saveScheme(courseId: number, input: SchemeInput): Promise<SchemeResult> {
  await ensureMigrated();
  const wrong = schemeProblem(input.items, input.rule);
  if (wrong) return { ok: false, error: wrong };
  const windows = await getAssessmentWindows();

  return inTransaction(async (tx): Promise<SchemeResult> => {
    const saved = await savedScheme(courseId, tx, true);
    if ((saved?.version ?? 0) !== input.version) return { ok: false, error: "Someone else changed this setup. Close the sheet and open it again." };
    const groups = (await tx.query(`SELECT id FROM wiserfiles_groups WHERE course_id = $1 ORDER BY id`, [courseId])).rows.map((g) => g.id as string);
    const rows = (await tx.query(
      `SELECT s.id, s.group_id, s.kind, s.sort_order, s.title, s.max_marks,
         (SELECT COUNT(*)::int FROM wiserfiles_assessment_marks m WHERE m.session_id = s.id AND (m.score IS NOT NULL OR m.absent)) AS marks
       FROM wiserfiles_group_sessions s JOIN wiserfiles_groups g ON g.id = s.group_id WHERE g.course_id = $1`,
      [courseId]
    )).rows;
    const key = (kind: unknown, order: unknown) => `${kind}:${order}`;
    const now = new Map<string, typeof rows>();
    for (const r of rows) now.set(key(r.kind, r.sort_order), [...(now.get(key(r.kind, r.sort_order)) ?? []), r]);
    const locked = (r: (typeof rows)[number]) => isAssessmentLockedFor(windows, r.kind as AssessKind, r.sort_order as number);

    const kept = new Set<string>();
    const last = new Map<AssessKind, number>();
    for (const r of rows) last.set(r.kind as AssessKind, Math.max(last.get(r.kind as AssessKind) ?? 0, r.sort_order as number));
    const items: SchemeItem[] = [];
    for (const i of input.items) {
      if (i.order == null) {
        const order = (last.get(i.kind) ?? 0) + 1;
        last.set(i.kind, order);
        items.push({ ...i, order });
        continue;
      }
      const k = key(i.kind, i.order);
      const before = now.get(k);
      if (!before || kept.has(k)) return { ok: false, error: "This setup is out of date. Close the sheet and open it again." };
      kept.add(k);
      if (before.some((r) => Number(r.max_marks) !== i.maxMarks)) {
        if (locked(before[0])) return { ok: false, error: `${before[0].title} is closed for editing, so what it is out of can't change.` };
        const over = await tx.query(
          `SELECT COUNT(*)::int AS n FROM wiserfiles_assessment_marks m
           JOIN wiserfiles_group_sessions s ON s.id = m.session_id
           JOIN wiserfiles_group_members gm ON gm.group_id = s.group_id AND gm.student_id = m.student_id
           WHERE s.id = ANY($1) AND m.score > $2`,
          [before.map((r) => r.id), i.maxMarks]
        );
        const n = Number(over.rows[0].n);
        if (n) return { ok: false, error: `${i.title}: ${n} ${n === 1 ? "mark is" : "marks are"} above ${i.maxMarks}. Correct ${n === 1 ? "it" : "them"} first.` };
      }
      items.push({ ...i, order: i.order });
    }

    const removed = rows.filter((r) => !kept.has(key(r.kind, r.sort_order)));
    const closed = removed.find(locked);
    if (closed) return { ok: false, error: `${closed.title} is closed for editing, so it can't be removed.` };
    const marks = removed.reduce((a, r) => a + Number(r.marks), 0);
    if (marks && input.deleteMarks !== marks) {
      const titles = [...new Set(removed.filter((r) => Number(r.marks)).map((r) => r.title as string))].sort();
      return { ok: false, error: "Removing these deletes marks.", removing: { titles, marks } };
    }

    if (removed.length) await tx.query(`DELETE FROM wiserfiles_group_sessions WHERE id = ANY($1)`, [removed.map((r) => r.id)]);
    for (const i of items) {
      const there = now.get(key(i.kind, i.order)) ?? [];
      if (there.length) await tx.query(`UPDATE wiserfiles_group_sessions SET title = $2, max_marks = $3, max_set = TRUE WHERE id = ANY($1)`, [there.map((r) => r.id), i.title, i.maxMarks]);
      const has = new Set(there.map((r) => r.group_id));
      for (const g of groups) if (!has.has(g)) await addItem(tx, g, i);
    }
    const count = (kind: AssessKind) => items.filter((i) => i.kind === kind).length;
    await tx.query(`UPDATE wiserfiles_groups SET session_count = $2, test_count = $3, exam_count = $4 WHERE course_id = $1`, [courseId, count("practical"), count("test"), count("exam")]);
    const next: SavedScheme = { version: input.version + 1, items: items.sort(byKind), rule: input.rule };
    await tx.query(`UPDATE wiserfiles_courses SET assessment_scheme = $2 WHERE id = $1`, [courseId, JSON.stringify(next)]);
    return { ok: true };
  });
}

export type RosterColumn = Omit<SchemeItem, "share"> & { share?: number };

export type RosterMarkRow = {
  group: string;
  userId: string;
  name: string;
  surname: string;
  programme: string;
  studentId: string;
  /** Raw scores, aligned with the columns array. Missing marks are 0, so a
   *  report never renders a dash/null. */
  scores: number[];
  /** What each column counts as in CA, in percent, aligned with the columns. */
  counted: number[];
  /** Continuous Assessment by the course's own rule, to one decimal place. */
  ca: number;
  /** Only when the course has a rule for the final mark. */
  final?: FinalMark;
};

/** Roster of group members with raw per-item marks (Practical 1, 2, …, Test 1, …).
 *  When groupId is null the roster spans one course (courseId), not the world. */
export async function getRosterWithMarks(
  groupId: string | null,
  courseId: number | null = null
): Promise<{ columns: RosterColumn[]; rows: RosterMarkRow[]; rule: CaRule; final: FinalRule | null }> {
  await ensureMigrated();
  const where = groupId ? "WHERE m.group_id = $1" : courseId != null ? "WHERE g.course_id = $1" : "";
  const params = groupId ? [groupId] : courseId != null ? [courseId] : [];
  const course = groupId ? ((await db.query(`SELECT course_id FROM wiserfiles_groups WHERE id = $1`, [groupId])).rows[0]?.course_id as number | undefined) ?? null : courseId;
  const saved = await savedScheme(course);
  const rule = saved?.rule ?? DEFAULT_RULE;
  const final = await getFinalRule(course);

  // Course-wide sheets are ordered Programme → Surname → Name (the signable
  // marks-sheet order); a single group's roster stays Surname → Name.
  const orderBy = groupId
    ? "ORDER BY LOWER(m.surname) ASC, LOWER(m.name) ASC, m.student_id ASC"
    : "ORDER BY LOWER(m.programme) ASC, LOWER(m.surname) ASC, LOWER(m.name) ASC, m.student_id ASC";

  const members = await db.query(
    `SELECT m.user_id, m.name, m.surname, m.programme, m.student_id, m.group_id, g.name AS group_name
     FROM wiserfiles_group_members m
     JOIN wiserfiles_groups g ON g.id = m.group_id
     ${where}
     ${orderBy}`,
    params
  );

  // Distinct assessment columns across the selected groups, by kind, then by
  // position. Exams come last.
  const colsFrom = groupId
    ? "FROM wiserfiles_group_sessions s"
    : "FROM wiserfiles_group_sessions s JOIN wiserfiles_groups g ON g.id = s.group_id";
  const colsWhere = groupId ? "WHERE s.group_id = $1" : courseId != null ? "WHERE g.course_id = $1" : "";
  const cols = await db.query(
    `SELECT s.kind, s.sort_order, MAX(s.title) AS title, MAX(s.max_marks) AS max_marks
     ${colsFrom}
     ${colsWhere}
     GROUP BY s.kind, s.sort_order`,
    params
  );
  const columns = cols.rows.filter((x) => isKind(x.kind)).map((x) => ({
    kind: x.kind as AssessKind,
    order: x.sort_order as number,
    title: x.title as string,
    maxMarks: x.max_marks as number,
    ...counting(saved, x.kind as AssessKind, x.sort_order as number),
  })).sort(byKind);

  // Sessions keyed by group + kind + sort_order so each student's raw score
  // maps to their own group's item of the same position.
  const sessions = await db.query(
    `SELECT group_id, kind, sort_order, id, max_marks FROM wiserfiles_group_sessions`
  );
  const sessionByKey = new Map<string, number>();
  const maxByKey = new Map<string, number>();
  for (const x of sessions.rows) {
    sessionByKey.set(`${x.group_id}:${x.kind}:${x.sort_order}`, x.id as number);
    maxByKey.set(`${x.group_id}:${x.kind}:${x.sort_order}`, Number(x.max_marks));
  }
  const maxFor = (gid: string, c: RosterColumn) => maxByKey.get(`${gid}:${c.kind}:${c.order}`) ?? c.maxMarks;

  const marks = await db.query(
    `SELECT student_id, session_id, score, absent FROM wiserfiles_assessment_marks`
  );
  const markMap = new Map<string, { score: number | null; absent: boolean }>();
  for (const x of marks.rows) {
    markMap.set(`${x.student_id}:${x.session_id}`, { score: x.score == null ? null : Number(x.score), absent: x.absent === true });
  }

  const rows: RosterMarkRow[] = members.rows.map((m) => {
    const studentNumber = m.student_id as string;
    const gid = m.group_id as string;
    const markFor = (c: RosterColumn) => markMap.get(`${studentNumber}:${sessionByKey.get(`${gid}:${c.kind}:${c.order}`)}`) ?? { score: null, absent: false };
    // A group's own maximum, should it still differ from the others.
    const mine = columns.map((c) => ({ ...c, maxMarks: maxFor(gid, c), ...markFor(c) }));
    return {
      group: m.group_name as string,
      userId: m.user_id as string,
      name: (m.name as string).toUpperCase(),
      surname: (m.surname as string).toUpperCase(),
      programme: (m.programme as string).toUpperCase(),
      studentId: m.student_id as string,
      scores: mine.map((c) => c.score ?? 0),
      counted: mine.map((c) => Number((countedPercent(c, c) ?? 0).toFixed(1))),
      ca: Number((workOutCa(mine, (c) => c, rule).ca ?? 0).toFixed(1)),
      ...(final ? { final: workOutFinal(mine, (c) => c, rule, final) } : {}),
    };
  });

  return { columns, rows, rule, final };
}

export type MarksSheetTable = {
  /** Full header row: No., Programme, ID number, Last name, First name, the
   *  practicals, tests and the rest, any capped ones, CA, exams, Signature. */
  headers: string[];
  /** Row values aligned with `headers`; the Signature cell is always "". */
  rows: (string | number)[][];
};

/** Ordered, render-ready rows for the signable whole-course marks sheet, in the
 *  order of the on-screen sheet, then an empty Signature. A mark that is not a
 *  percentage already is followed by one: in its own column for a spreadsheet,
 *  or in the same cell, "8 (80%)", for paper. */
export function buildMarksSheetTable(data: { columns: RosterColumn[]; rows: RosterMarkRow[] }, percents: "columns" | "cells" = "columns"): MarksSheetTable {
  const at = data.columns.map((c, i) => ({ c, i }));
  const work = at.filter(({ c }) => c.kind !== "exam");
  const exams = at.filter(({ c }) => c.kind === "exam");
  const capped = work.filter(({ c }) => c.cap != null);
  const apart = percents === "columns";
  const head = ({ c }: (typeof at)[number]) => [
    apart ? `${c.title} (${c.maxMarks === 100 ? "%" : `out of ${c.maxMarks}`})` : c.title,
    ...(apart && c.maxMarks !== 100 ? [`${c.title} (%)`] : []),
  ];
  const cells = (r: RosterMarkRow) => ({ c, i }: (typeof at)[number]): (string | number)[] =>
    apart ? [r.scores[i], ...(c.maxMarks !== 100 ? [Number(formatCa(toPercent(r.scores[i], c.maxMarks) as number))] : [])] : [showScore(r.scores[i], c.maxMarks)];

  // Only for a course that combines CA and the exam.
  const combined = data.rows.some((r) => r.final);

  const headers = [
    "No.", "Programme", "ID number", "Last name", "First name",
    ...work.flatMap(head),
    ...capped.map(({ c }) => `${c.title} capped`),
    "CA",
    ...exams.flatMap(head),
    ...(combined ? ["Final", "Result"] : []),
    "Signature",
  ];
  const rows = data.rows.map((r, n) => [
    n + 1, r.programme, r.studentId, r.surname, r.name,
    ...work.flatMap(cells(r)),
    ...capped.map(({ i }) => r.counted[i]),
    r.ca,
    ...exams.flatMap(cells(r)),
    ...(combined ? [r.final?.final ?? "", r.final ? OUTCOMES[r.final.outcome] : ""] : []),
    "",
  ]);
  return { headers, rows };
}

export type StudentScoreRow = {
  id: number;
  kind: AssessKind;
  title: string;
  maxMarks: number;
  score: number | null;
  /** What it counts as, in percent, when it is held to a maximum. */
  capped: { most: number; counts: number } | null;
};

/** A student's own scores, keyed by the student number so one account can
 *  never see another student's marks. Sessions hidden by the admin's
 *  student-marks visibility setting are omitted entirely (see
 *  lib/student-marks-visibility.ts). Exam marks are left out unless the admin
 *  released them, and CA is null when it is hidden. */
export async function getStudentScores(
  groupId: string,
  studentNumber: string
): Promise<{ items: StudentScoreRow[]; ca: number | null; rule: string | null; final: { mark: number; result: string; rule: string } | null }> {
  const { courseId, saved } = await ensureItems(groupId);
  const visibility = await getStudentMarksVisibility();

  const rows = await db.query(
    `SELECT id, kind, title, max_marks, sort_order FROM wiserfiles_group_sessions WHERE group_id = $1`,
    [groupId]
  );
  const marks = await db.query(
    `SELECT m.session_id, m.score, m.absent
     FROM wiserfiles_assessment_marks m
     JOIN wiserfiles_group_sessions s ON s.id = m.session_id
     WHERE s.group_id = $1 AND m.student_id = $2`,
    [groupId, studentNumber]
  );
  const scores = new Map(marks.rows.map((x) => [x.session_id as number, { score: x.score == null ? null : Number(x.score), absent: x.absent === true }]));
  const items = rows.rows.filter((x) => isKind(x.kind)).map((x) => ({
    id: x.id as number,
    kind: x.kind as AssessKind,
    order: x.sort_order as number,
    title: x.title as string,
    maxMarks: Number(x.max_marks),
    ...(scores.get(x.id as number) ?? { score: null, absent: false }),
    ...counting(saved, x.kind as AssessKind, x.sort_order as number),
  })).sort(byKind);

  // Exams have their own switch, hidden by default. The rest go by kind or one by one.
  const shown = items.filter((i) => (i.kind === "exam" ? isExamVisible(visibility) : isSessionVisible(i.kind, i.order, visibility)));
  const rule = saved?.rule ?? DEFAULT_RULE;
  const caps = isTest3CappedVisible(visibility);
  const ca = isCaVisible(visibility);
  // With the final mark and CA anyone can work out the exam, so it needs both.
  const finalRule = ca && isExamVisible(visibility) ? await getFinalRule(courseId) : null;
  const done = finalRule && workOutFinal(items, (i) => i, rule, finalRule);
  return {
    items: shown.map((i) => ({
      id: i.id, kind: i.kind, title: i.title, maxMarks: i.maxMarks, score: i.score,
      capped: caps && i.cap != null && i.kind !== "exam" ? { most: i.cap, counts: countedPercent(i, i) ?? 0 } : null,
    })),
    // From every practical and test, also the hidden ones, so that hiding one
    // never silently changes the summary.
    ca: ca ? workOutCa(items, (i) => i, rule).ca : null,
    rule: ca ? describeRule(items, rule) : null,
    final: finalRule && done?.final != null ? { mark: done.final, result: OUTCOMES[done.outcome], rule: describeFinal(finalRule, rule.needed) } : null,
  };
}
