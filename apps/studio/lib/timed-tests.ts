// Timed test rules that need no database.
import { createHash } from "node:crypto";

/** The browser hands in at zero. This allows for a slow connection. */
export const GRACE_SECONDS = 10;

/** Every student gets the questions in their own order, the same on each visit. */
export function questionOrder<T extends { id: number }>(items: T[], testId: number, userId: string): T[] {
  const key = (id: number) => createHash("sha256").update(`${testId}:${userId}:${id}`).digest("hex");
  return items.map((item) => ({ item, key: key(item.id) })).sort((a, b) => (a.key < b.key ? -1 : 1)).map((x) => x.item);
}

/** Nothing written, or only the code the question came with. */
export function isBlank(code: string, starter: string): boolean {
  const plain = (s: string) => s.replace(/\s+/g, "");
  return !plain(code) || plain(code) === plain(starter);
}
