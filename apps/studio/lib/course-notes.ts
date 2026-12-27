// Course notes: ordinary Markdown, plus code that runs, maths and quick checks.
// Pure functions, safe to import in the browser.

export type Quiz = { question: string; options: string[]; correct: number | null };
export type NotePart =
  | { kind: "text"; text: string }
  | { kind: "code"; language: "python" | "cpp"; code: string }
  | ({ kind: "quiz"; index: number } & Quiz);

const RUNNABLE: Record<string, "python" | "cpp"> = { python: "python", py: "python", cpp: "cpp", "c++": "cpp" };
const OPTION = /^\s*[-*]\s+(?:\[([ xX])\]\s*)?(.+)$/;

export function parseQuiz(text: string): Quiz {
  const question: string[] = [];
  const options: string[] = [];
  let correct: number | null = null;
  for (const line of text.split("\n")) {
    const option = OPTION.exec(line);
    if (option) {
      if (option[1]?.toLowerCase() === "x") correct = options.length;
      options.push(option[2].trim());
    } else if (!options.length) question.push(line);
  }
  return { question: question.join("\n").trim(), options, correct };
}

/** Walks the fenced blocks of a note. The callback sees each block's language
 *  and content, and can replace the whole block. */
function mapFences(body: string, onFence: (language: string, content: string, raw: string) => string | null, onText: (text: string) => string): string {
  const out: string[] = [];
  let text: string[] = [];
  const flush = () => { if (text.length) out.push(onText(text.join("\n"))); text = []; };
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const open = /^(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/.exec(lines[i]);
    if (!open) { text.push(lines[i]); continue; }
    let end = i + 1;
    while (end < lines.length && !(lines[end].trim().startsWith(open[1]) && /^(`+|~+)$/.test(lines[end].trim()))) end += 1;
    flush();
    const content = lines.slice(i + 1, end).join("\n");
    const raw = lines.slice(i, end + 1).join("\n");
    out.push(onFence(open[2].toLowerCase(), content, raw) ?? raw);
    i = end;
  }
  flush();
  return out.join("\n");
}

export function splitNote(body: string): NotePart[] {
  const parts: NotePart[] = [];
  let quizzes = 0;
  const addText = (text: string) => {
    const last = parts[parts.length - 1];
    if (last?.kind === "text") last.text += `\n${text}`;
    else if (text.trim()) parts.push({ kind: "text", text });
  };
  mapFences(
    body,
    (language, content, raw) => {
      if (language === "quiz") { parts.push({ kind: "quiz", index: quizzes, ...parseQuiz(content) }); quizzes += 1; }
      else if (RUNNABLE[language]) parts.push({ kind: "code", language: RUNNABLE[language], code: content });
      else addText(raw);
      return null;
    },
    (text) => { addText(text); return text; }
  );
  return parts;
}

export const quizzesIn = (body: string): Quiz[] => splitNote(body).filter((p) => p.kind === "quiz");

/** What stops a note from being shared, in words for the lecturer. */
export function noteProblem(body: string): string | null {
  for (const [i, quiz] of quizzesIn(body).entries()) {
    const which = `Quick check ${i + 1}`;
    if (!quiz.question) return `${which} has no question.`;
    if (quiz.options.length < 2) return `${which} needs at least two answers, each on a line that starts with a dash.`;
    if (quiz.correct === null) return `${which}: put [x] before the right answer.`;
  }
  return null;
}

/** The note as a student gets it: no right answers, except where they have
 *  already answered. */
export function hideAnswers(body: string, answered: (index: number) => boolean): string {
  let index = -1;
  return mapFences(
    body,
    (language, content) => {
      if (language !== "quiz") return null;
      index += 1;
      if (answered(index)) return null;
      return `\`\`\`quiz\n${content.split("\n").map((l) => l.replace(/^(\s*[-*]\s+)\[[ xX]\]\s*/, "$1")).join("\n")}\n\`\`\``;
    },
    (text) => text
  );
}

/** Marks maths so the renderer can find it: $$…$$ becomes a math block and
 *  $…$ becomes `$…$`. Prices such as "$5 and $6" are left alone. */
export function markMaths(text: string): string {
  return mapFences(text, () => null, (plain) =>
    plain
      .split(/(`+[^`]*`+)/)
      .map((piece, i) =>
        i % 2
          ? piece
          : piece
              .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex: string) => `\n\`\`\`math\n${tex.trim()}\n\`\`\`\n`)
              .replace(/(^|[^\\$\w])\$(?![\s$])([^$\n`]*?[^\s$\\])\$(?![\d$])/g, (_, before: string, tex: string) => `${before}\`$${tex}$\``)
      )
      .join("")
  );
}

/** A web address that is safe to put in a link, or null. */
export function webAddress(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/:]+\.[^/:]+:\d/.test(text) ? text : `https://${text}`);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".") ? url.href : null;
  } catch {
    return null;
  }
}

export type SessionTimes = { startsAt: string; minutes: number; weekly: boolean; until: string | null };
const WEEK = 7 * 86_400_000;
/** Students can enter this long before the start. */
const EARLY = 10 * 60_000;

/** The class that is on now or comes next, or null when there are no more. */
export function nextSession(s: SessionTimes, now = new Date()): { start: Date; end: Date; live: boolean } | null {
  const length = s.minutes * 60_000;
  let start = Date.parse(s.startsAt);
  if (Number.isNaN(start)) return null;
  if (s.weekly && start + length <= now.getTime()) start += Math.ceil((now.getTime() - start - length + 1) / WEEK) * WEEK;
  if (start + length <= now.getTime()) return null;
  if (s.weekly && s.until && start > Date.parse(s.until)) return null;
  return { start: new Date(start), end: new Date(start + length), live: now.getTime() >= start - EARLY };
}

/** Groups notes under their topic, "Week 2" before "Week 10", loose ones last. */
export function byTopic<T extends { topic: string }>(items: T[]): { topic: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.topic, [...(groups.get(item.topic) ?? []), item]);
  return [...groups].map(([topic, list]) => ({ topic, items: list })).sort((a, b) =>
    a.topic === "" ? 1 : b.topic === "" ? -1 : a.topic.localeCompare(b.topic, "en", { numeric: true, sensitivity: "base" })
  );
}
