// Multiple choice rules that need no database. An answer travels and is kept
// as the positions picked, in order: "0,2". Which ones are right stays on the
// server until the test has closed.

/** An ordinary assignment, and a test, where short questions add up. */
export const MAX_EXERCISES = 30;
export const MAX_QUESTIONS = 100;
export const MAX_OPTIONS = 8;

export type ChoiceInput = { statement: string; options: string[]; right: number[]; points: number };

export function readPicks(code: string): number[] {
  const picks = code.split(",").filter((x) => /^\d{1,2}$/.test(x)).map(Number);
  return [...new Set(picks)].sort((a, b) => a - b);
}
export const writePicks = (picks: number[]) => [...picks].sort((a, b) => a - b).join(",");

/** Each right pick counts and each wrong one takes a right one away, so that
 *  ticking everything earns nothing. */
export function markPicks(code: string, right: number[]): { passed: number; total: number } {
  const picks = readPicks(code);
  const hits = picks.filter((p) => right.includes(p)).length;
  return { passed: Math.max(0, hits - (picks.length - hits)), total: right.length };
}

/** The question's first line, short enough for a list or a table heading. */
export function choiceTitle(statement: string): string {
  const line = statement.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("```")) ?? "Question";
  const words = line.replace(/^#+\s*/, "").replace(/[`*]/g, "");
  return words.length <= 48 ? words : `${words.slice(0, 46).replace(/\s+\S*$/, "")}…`;
}

/** What a lecturer sent, or a sentence on what is missing. */
export function readChoice(body: Record<string, unknown>): ChoiceInput | string {
  // Postgres text can't hold a zero byte.
  const text = (v: unknown, max: number) => String(v ?? "").replaceAll("\0", "").trim().slice(0, max);
  const statement = text(body.statement, 8000);
  const rows = (Array.isArray(body.options) ? body.options : []).map((o) => ({ text: text(o?.text, 1000), right: o?.right === true }));
  const kept = rows.filter((o) => o.text);
  const points = Number(body.points);
  if (!statement) return "Write the question first.";
  if (rows.some((o) => o.right && !o.text)) return "You ticked an answer that is empty.";
  if (kept.length < 2) return "Give at least two answers to choose from.";
  if (kept.length > MAX_OPTIONS) return `Give at most ${MAX_OPTIONS} answers.`;
  if (new Set(kept.map((o) => o.text)).size < kept.length) return "Two of the answers are the same.";
  const right = kept.flatMap((o, i) => (o.right ? [i] : []));
  if (!right.length) return "Tick the right answer.";
  if (right.length === kept.length) return "Every answer is ticked as right. Leave at least one wrong.";
  if (!Number.isInteger(points) || points < 1 || points > 100) return "Give the question a whole number of marks from 1 to 100.";
  return { statement, options: kept.map((o) => o.text), right, points };
}
