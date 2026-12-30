// The short list behind the "Your projects" cards: names, dates and the first
// lines, never the files. A copy stays in this browser so the cards are there
// at once on the next visit, while the account is checked for changes.

import type { EditorMode } from "@/lib/highlighters";

export type ProjectSummary = {
  id: string;
  name: string;
  updatedAt: string;
  type?: EditorMode;
  fileCount?: number;
  /** The first lines of the main file. */
  snippet?: string;
};

type Entry = { path: string; kind: string; content: string };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "wiserfiles-project-list";
/** Far more than anyone has: only there so that a list can never grow without end. */
export const LIST_LIMIT = 1000;

export function summarizeFiles(entries: Entry[]): { fileCount: number; snippet: string } {
  const files = entries.filter((e) => e.kind === "file");
  const main = files.find((f) => /^main\.(tex|py|cpp)$/.test(f.path)) ?? files[0];
  return { fileCount: files.length, snippet: (main?.content ?? "").slice(0, 400).split("\n").slice(0, 5).join("\n") };
}

/** The list as this person last saw it here. Never another person's. */
export function readProjectList(store: Store, user: string): ProjectSummary[] {
  try {
    const saved = JSON.parse(store.getItem(KEY) || "null") as { user?: string; projects?: ProjectSummary[] } | null;
    if (saved?.user !== user || !Array.isArray(saved.projects)) return [];
    return saved.projects.filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && typeof p.updatedAt === "string");
  } catch {
    return [];
  }
}

export function writeProjectList(store: Store, user: string, projects: ProjectSummary[]): void {
  try {
    // Cover pictures are left out: they would fill the browser's storage.
    const short = projects.slice(0, LIST_LIMIT).map(({ id, name, updatedAt, type, fileCount, snippet }) => ({ id, name, updatedAt, type, fileCount, snippet }));
    store.setItem(KEY, JSON.stringify({ user, projects: short }));
  } catch {
    // Storage is full or blocked. The list still comes from the account.
  }
}

export function clearProjectList(store: Store): void {
  try {
    store.removeItem(KEY);
  } catch {
    // Storage is blocked, so nothing was kept.
  }
}

/**
 * The account's list, plus anything that changed here while it was on its way:
 * a project made or renamed meanwhile stays, a deleted one does not come back.
 */
export function mergeProjectList<P extends ProjectSummary>(
  account: ProjectSummary[],
  shown: P[],
  openedHere: ReadonlySet<string>,
  deletedHere: ReadonlySet<string>
): Array<P | ProjectSummary> {
  const onAccount = new Set(account.map((p) => p.id));
  const local = new Map(shown.map((p) => [p.id, p]));
  const onlyHere = shown.filter((p) => !onAccount.has(p.id) && openedHere.has(p.id));
  return [
    ...onlyHere,
    ...account.map((p) => {
      const mine = local.get(p.id);
      return mine && Date.parse(mine.updatedAt) > Date.parse(p.updatedAt) ? { ...p, ...mine } : { ...mine, ...p };
    }),
  ].filter((p) => !deletedHere.has(p.id)).slice(0, LIST_LIMIT);
}
