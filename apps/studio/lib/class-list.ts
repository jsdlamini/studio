// Pure helpers for joining a course (safe to import in the browser).

/** Accept whatever a student pastes: the code, the code with spaces or dashes,
 *  or the whole join link. */
export function normalizeJoinCode(input: string): string {
  const text = input.trim();
  const fromLink = /[?&]code=([^&#\s]+)/i.exec(text)?.[1];
  let code = text;
  if (fromLink) {
    try {
      code = decodeURIComponent(fromLink);
    } catch {
      code = fromLink;
    }
  }
  return code.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 32);
}

export type ClassListEntry = { studentId: string; email: string };

const EMAIL = /[^\s,;<>"']+@[^\s,;<>"']+\.[a-z]{2,}/i;
const STUDENT_NUMBER = /^\d{4,12}$/;

/** Read a pasted class list. Each line may hold a student number, an email, or
 *  both, in any column order, so an export from Excel or the registry works
 *  without cleaning up. Lines with neither (headings, names) are reported. */
export function parseClassList(text: string): { entries: ClassListEntry[]; skipped: string[] } {
  const entries: ClassListEntry[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const email = EMAIL.exec(line)?.[0].toLowerCase() ?? "";
    const studentId =
      line
        .split(/[\s,;|]+/)
        .map((cell) => cell.replace(/^["']|["']$/g, ""))
        .find((cell) => STUDENT_NUMBER.test(cell)) ?? "";
    if (!email && !studentId) {
      skipped.push(line.slice(0, 80));
      continue;
    }
    const key = studentId || email;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ studentId, email });
  }
  return { entries, skipped };
}

/** Who may use a course's join link. */
export type JoinPolicy = "open" | "approve" | "list";
export const readJoinPolicy = (value: unknown): JoinPolicy => (value === "list" || value === "approve" ? value : "open");

/** The same, for a practical group. */
export const GROUP_DECLINE_REASONS = [
  "This group is for another programme.",
  "This group is needed for other students. Choose another group.",
  "Stay in the group you were given.",
];

/** Ready-made answers for turning down a request. The lecturer can also type one. */
export const DECLINE_REASONS = [
  "You are not registered for this course.",
  "Your student number is missing or wrong. Ask again with the right one.",
  "I don't recognise your name. Use your full name in your account, then ask again.",
  "You already joined with another account.",
];
