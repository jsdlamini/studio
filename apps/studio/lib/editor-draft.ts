// Keeps the latest typing in this browser until the project is saved, so a
// refresh, a closed tab or a lost connection never loses work.

export type Draft = { user: string; projectId: string; savedAt: string; files: Record<string, string> };

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "wiserfiles-unsaved-draft";

export function readDraft(store: Store, user: string, projectId: string): Draft | null {
  try {
    const draft = JSON.parse(store.getItem(KEY) || "null") as Draft | null;
    return draft && draft.user === user && draft.projectId === projectId && typeof draft.files === "object" ? draft : null;
  } catch {
    return null;
  }
}

export function writeDraft(store: Store, draft: Draft): void {
  try {
    if (Object.keys(draft.files).length) store.setItem(KEY, JSON.stringify(draft));
    else store.removeItem(KEY);
  } catch {
    // Storage is full or blocked. The normal save still runs.
  }
}

/** Puts unsaved typing back, unless the project was saved more recently. */
export function applyDraft<E extends { path: string; kind: string; content: string }>(
  entries: E[],
  updatedAt: string | undefined,
  draft: Draft | null
): { entries: E[]; restored: string[] } {
  if (!draft || (updatedAt && Date.parse(updatedAt) >= Date.parse(draft.savedAt))) return { entries, restored: [] };
  const restored: string[] = [];
  const next = entries.map((entry) => {
    const text = draft.files[entry.path];
    if (entry.kind !== "file" || typeof text !== "string" || text === entry.content) return entry;
    restored.push(entry.path);
    return { ...entry, content: text };
  });
  return restored.length ? { entries: next, restored } : { entries, restored };
}
