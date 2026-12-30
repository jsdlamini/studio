// Assignment rules that need no database: titles, deadlines, marks, insight.
export type Exercise = {
  id: number;
  title: string;
  language: "python" | "cpp";
  points: number;
  own: boolean;
  /** Only for a multiple choice question: what to choose from, and how many. */
  options?: string[];
  pick?: "one" | "many";
};

export type WorkRow = {
  userId: string;
  challengeId: number;
  attempts: number;
  bestPassed: number;
  testsTotal: number;
  late: boolean;
  codeHash: string | null;
  lastAt: string;
};

/** "py-gen-sum-two-1" reads as "Sum two". */
export function exerciseTitle(slug: string, title: string): string {
  if (title.trim()) return title.trim();
  const words = slug.replace(/^(py|cpp)-(gen-)?/, "").replace(/-\d+$/, "").replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type Window = { opensAt: string | null; dueAt: string | null; allowLate: boolean };

export function windowState(w: Window, now: number): "upcoming" | "open" | "late" | "closed" {
  if (w.opensAt && now < Date.parse(w.opensAt)) return "upcoming";
  if (!w.dueAt || now <= Date.parse(w.dueAt)) return "open";
  return w.allowLate ? "late" : "closed";
}

/** With part marks: the share of hidden tests passed. Without: all or nothing,
 *  so a lucky guess on a yes-or-no question earns nothing. */
export function exerciseMark(points: number, passed: number, total: number, partMarks = true): number {
  if (!partMarks) return total > 0 && passed === total ? points : 0;
  return total > 0 ? Math.round((points * passed * 10) / total) / 10 : 0;
}

export const isSolved = (w?: Pick<WorkRow, "bestPassed" | "testsTotal">) =>
  Boolean(w && w.testsTotal > 0 && w.bestPassed === w.testsTotal);

/** Three tries without a full solution: worth a word in class. */
export const STUCK_AFTER = 3;

/** Layout never makes two programs different; everything else does. */
export function normalizeCode(code: string): string {
  return code.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}

/** Short answers match by chance, so only longer programs are compared. */
export const MIN_COMPARABLE_LENGTH = 160;

export type Student = { userId: string; name: string; studentId: string; lastPractice: string | null };

export function classInsight(exercises: Exercise[], students: Student[], work: WorkRow[], now: number, partMarks = true) {
  const ids = new Set(students.map((s) => s.userId));
  const rows = work.filter((w) => ids.has(w.userId));
  const cell = new Map(rows.map((w) => [`${w.userId}:${w.challengeId}`, w]));

  const perExercise = exercises.map((e) => {
    const mine = rows.filter((w) => w.challengeId === e.id && w.attempts > 0);
    return {
      id: e.id,
      title: e.title,
      solved: mine.filter(isSolved).length,
      stuck: mine.filter((w) => !isSolved(w) && w.attempts >= STUCK_AFTER).length,
      notStarted: students.length - mine.length,
    };
  });

  const maxMark = exercises.reduce((n, e) => n + e.points, 0);
  const marks = students.map((s) => {
    const cells = exercises.map((e) => cell.get(`${s.userId}:${e.id}`));
    const mark = exercises.reduce((n, e, i) => n + exerciseMark(e.points, cells[i]?.bestPassed ?? 0, cells[i]?.testsTotal ?? 0, partMarks), 0);
    return {
      ...s,
      mark: Math.round(mark * 10) / 10,
      solved: cells.filter(isSolved).length,
      late: cells.some((c) => c?.late && c.bestPassed > 0),
      cells: cells.map((c) => (!c || !c.attempts ? "none" : isSolved(c) ? "solved" : c.attempts >= STUCK_AFTER ? "stuck" : "trying")),
    };
  });

  const checkIn: { userIds: string[]; reason: string; order: number }[] = [];
  for (const m of marks) {
    const hardest = exercises
      .map((e) => ({ e, w: cell.get(`${m.userId}:${e.id}`) }))
      .filter(({ w }) => w && !isSolved(w) && w.attempts >= STUCK_AFTER)
      .sort((a, b) => b.w!.attempts - a.w!.attempts)[0];
    if (hardest) {
      checkIn.push({ userIds: [m.userId], reason: `${hardest.w!.attempts} tries on ${hardest.e.title}`, order: 1000 + hardest.w!.attempts });
      continue;
    }
    const last = Math.max(
      ...rows.filter((w) => w.userId === m.userId).map((w) => Date.parse(w.lastAt)),
      m.lastPractice ? Date.parse(m.lastPractice) : 0
    );
    if (!last) checkIn.push({ userIds: [m.userId], reason: "Has not started", order: 500 });
    else {
      const days = Math.floor((now - last) / 86_400_000);
      if (days >= 7 && m.solved < exercises.length) checkIn.push({ userIds: [m.userId], reason: `No activity for ${days} days`, order: 600 + days });
    }
  }

  const same: { userIds: string[]; title: string }[] = [];
  for (const e of exercises) {
    const byHash = new Map<string, string[]>();
    for (const w of rows) {
      if (w.challengeId === e.id && w.codeHash) byHash.set(w.codeHash, [...(byHash.get(w.codeHash) ?? []), w.userId]);
    }
    for (const userIds of byHash.values()) if (userIds.length > 1) same.push({ userIds, title: e.title });
  }

  return { maxMark, perExercise, marks, checkIn: checkIn.sort((a, b) => b.order - a.order).map(({ userIds, reason }) => ({ userIds, reason })), same };
}

export function marksCsv(title: string, exercises: Exercise[], insight: ReturnType<typeof classInsight>): string {
  // A leading = + - @ would run as a formula when the file opens in Excel.
  const cell = (v: string | number) => {
    const text = typeof v === "number" ? String(v) : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = [
    ["Student number", "Name", ...exercises.map((e) => `${e.title} (${e.points})`), `${title} (${insight.maxMark})`, "Late"],
    ...insight.marks.map((m) => [m.studentId, m.name, ...m.cells.map((c) => (c === "none" ? "not started" : c)), m.mark, m.late ? "yes" : ""]),
  ];
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
