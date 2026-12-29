// Moves project files into the sandbox and brings back what a program saved.
import { isBinaryAssetPath } from "./project-assets";

type FileEntry = { path: string; kind: "file" | "folder"; content: string };
export type SandboxFile = { path: string; content: string; encoding?: "base64" };
export type ChangedFile = { path: string; b64: string };

/** Pictures and PDFs are kept as base64, so the sandbox must decode them. */
export function toSandboxFiles(entries: FileEntry[]): SandboxFile[] {
  return entries
    .filter((e) => e.kind === "file" && !(isBinaryAssetPath(e.path) && !e.content))
    .map((e) =>
      isBinaryAssetPath(e.path)
        ? { path: e.path, content: e.content.replace(/^data:[^,]*,/, ""), encoding: "base64" }
        : { path: e.path, content: e.content }
    );
}

/** The text of a file, or null when it is not text (a spreadsheet, a program). */
function readText(b64: string): string | null {
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}

/**
 * Puts files a program saved into the project. `sent` is what the program was
 * given: a file edited here since then keeps the person's version.
 */
export function mergeProgramFiles<T extends FileEntry>(
  entries: T[],
  sent: ReadonlyMap<string, string>,
  changed: ChangedFile[]
): { entries: (T | FileEntry)[]; saved: string[]; kept: string[]; unreadable: string[] } {
  const next: (T | FileEntry)[] = [...entries];
  const saved: string[] = [];
  const kept: string[] = [];
  const unreadable: string[] = [];
  for (const file of changed) {
    const content = isBinaryAssetPath(file.path) ? file.b64 : readText(file.b64);
    if (content === null) {
      unreadable.push(file.path);
      continue;
    }
    const at = next.findIndex((e) => e.kind === "file" && e.path === file.path);
    if (at === -1) next.push({ path: file.path, kind: "file", content });
    else if (next[at].content === content) continue;
    else if (next[at].content !== sent.get(file.path)) {
      kept.push(file.path);
      continue;
    } else next[at] = { ...next[at], content };
    saved.push(file.path);
  }
  return { entries: saved.length ? next : entries, saved, kept, unreadable };
}
