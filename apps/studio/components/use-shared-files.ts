"use client";

// Keeps the list of files of a shared project in step: what one person adds,
// renames or deletes reaches the others. The text inside a file has its own sync.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { isBinaryAssetPath } from "@/lib/project-assets";
import type { ProjectAccess } from "@/lib/project-access";
import type { SharedFile } from "@/lib/project-files";

type Entry = { path: string; kind: "file" | "folder"; content: string };
type Props = {
  /** Empty while no project is open. */
  projectId: string;
  entries: Entry[];
  /** When the project was last saved, as it was when it was opened. */
  savedAt: () => string;
  /** The text both sides last agreed on, if the file was opened. */
  agreedText: (path: string) => string | undefined;
  onAccess: (access: ProjectAccess) => void;
  onChange: (change: (current: Entry[]) => Entry[], news: { added: string[]; removed: string[] }) => void;
  /** This person was taken off the project. What they have is their own copy now. */
  onRemoved: () => void;
  onProblem: (message: string) => void;
};

const CHECK_EVERY = 8_000;
const BATCH = 6_000_000;
const isPicture = (e: Pick<Entry, "path" | "kind">) => e.kind === "file" && isBinaryAssetPath(e.path);
/** What tells one version of an entry from another. Text is not looked at here. */
const mark = (e: Entry) => (isPicture(e) ? e.content : "");

export function useSharedFiles({ projectId, entries, savedAt, agreedText, onAccess, onChange, onRemoved, onProblem }: Props) {
  // known: the files both sides agree on, with the content of the pictures.
  const state = useRef({ projectId: "", known: new Map<string, string>(), seen: new Map<string, string>(), shared: false, access: "", sending: false, stopped: false, round: 0 });

  const check = useEffectEvent(async () => {
    const s = state.current;
    if (!projectId || s.projectId !== projectId || s.sending || s.stopped) return;
    const round = ++s.round;
    const current = () => state.current === s && s.round === round && !s.sending;
    const base = `/api/project-files?projectId=${encodeURIComponent(projectId)}`;
    const res = await fetch(base, { cache: "no-store" }).catch(() => null);
    if (!res || !current()) return;
    if (res.status === 403) {
      s.stopped = true;
      onRemoved();
      return;
    }
    if (!res.ok) return;
    const data = (await res.json().catch(() => null)) as { access: ProjectAccess; files: SharedFile[] | null } | null;
    if (!data?.files || !current()) return;
    s.shared = true;
    if (s.access !== data.access) onAccess(data.access);
    s.access = data.access;

    const mine = new Map(entries.map((e) => [e.path, e]));
    const opened = savedAt();
    const get = async (path: string) => {
      const r = await fetch(`${base}&path=${encodeURIComponent(path)}`, { cache: "no-store" }).catch(() => null);
      return r?.ok ? ((await r.json()) as { content: string }).content : null;
    };
    const put = new Map<string, Entry>();
    const drop = new Set<string>();
    for (const f of data.files) {
      const here = mine.get(f.path);
      const news = s.seen.get(f.path) !== f.at;
      if (f.removed) {
        // Added here and not sent yet: it stays.
        if (!here || !s.known.has(f.path)) continue;
        if (here.kind === "file" && !isPicture(here)) {
          const agreed = agreedText(f.path);
          const typedSince = agreed !== undefined && agreed !== here.content;
          const older = data.access !== "read" && !typedSince && Date.parse(opened) <= Date.parse(f.at);
          // Work of my own that nobody else has seen must not disappear.
          if (!older && (await get(f.path)) !== here.content) continue;
        }
        drop.add(f.path);
      } else if (!here) {
        // Deleted here and not sent yet, or deleted by someone who may only read.
        if (s.known.has(f.path)) continue;
        const content = f.kind === "folder" ? "" : await get(f.path);
        if (content === null) continue;
        put.set(f.path, { path: f.path, kind: f.kind, content });
      } else if (isPicture(here) && news && (!here.content || s.seen.has(f.path) || !(Date.parse(opened) > Date.parse(f.at)))) {
        const content = await get(f.path);
        if (content && content !== here.content) put.set(f.path, { ...here, content });
      }
      if (!current()) return;
      s.seen.set(f.path, f.at);
    }
    if (!current() || (!put.size && !drop.size)) return;
    const added = [...put.keys()].filter((p) => !mine.has(p));
    for (const [path, e] of put) s.known.set(path, mark(e));
    for (const path of drop) s.known.delete(path);
    onChange(
      (now) => {
        const kept = now.filter((e) => !drop.has(e.path)).map((e) => (isPicture(e) && put.has(e.path) ? put.get(e.path)! : e));
        const next = [...kept, ...[...put.values()].filter((e) => !kept.some((k) => k.path === e.path))];
        return next.some((e) => e.kind === "file") ? next : now;
      },
      { added, removed: [...drop] }
    );
  });

  const send = useEffectEvent(async () => {
    const s = state.current;
    if (!projectId || s.projectId !== projectId || !s.shared || s.access === "read" || s.sending || s.stopped) return;
    const mine = new Map(entries.map((e) => [e.path, e]));
    const removed = [...s.known.keys()].filter((p) => !mine.has(p));
    // Nothing in common: this is another project still on its way in.
    if (s.known.size && removed.length === s.known.size) return;
    const added = entries.filter((e) => !s.known.has(e.path) || (isPicture(e) && e.content && s.known.get(e.path) && s.known.get(e.path) !== e.content));
    // A picture's bytes that came back from the account are not a change.
    for (const e of entries) if (isPicture(e) && e.content && s.known.get(e.path) === "") s.known.set(e.path, e.content);
    if (!added.length && !removed.length) return;
    s.sending = true;
    s.round += 1;
    try {
      const batches: Entry[][] = [[]];
      let size = 0;
      for (const e of added) {
        if (size + e.content.length > BATCH && batches.at(-1)!.length) { batches.push([]); size = 0; }
        batches.at(-1)!.push(e);
        size += e.content.length;
      }
      for (const [i, batch] of batches.entries()) {
        const gone = i ? [] : removed;
        const res = await fetch("/api/project-files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, added: batch, removed: gone }),
        });
        const data = (await res.json().catch(() => null)) as { files?: SharedFile[]; error?: string } | null;
        if (state.current !== s) return;
        if (res.status === 403) { s.sending = false; void check(); return; }
        // A file the account can't take is not tried again and again.
        if (!res.ok && res.status !== 400) return;
        if (!res.ok) onProblem(data?.error || "A new file could not be shared.");
        for (const p of gone) s.known.delete(p);
        for (const e of batch) s.known.set(e.path, mark(e));
        const sent = new Set([...gone, ...batch.map((e) => e.path)]);
        for (const f of data?.files ?? []) if (sent.has(f.path)) s.seen.set(f.path, f.at);
      }
    } catch {
      // Offline. The next change or check sends it.
    } finally {
      s.sending = false;
    }
  });

  const open = useEffectEvent(() => {
    state.current = { projectId, known: new Map(entries.map((e) => [e.path, mark(e)])), seen: new Map(), shared: false, access: "", sending: false, stopped: false, round: 0 };
    if (projectId) void check();
  });
  useEffect(() => {
    open();
    if (!projectId) return;
    const timer = setInterval(() => {
      if (state.current.shared && !document.hidden) void send().then(() => check());
    }, CHECK_EVERY);
    return () => clearInterval(timer);
  }, [projectId]);

  useEffect(() => {
    const timer = setTimeout(() => void send(), 1000);
    return () => clearTimeout(timer);
  }, [entries]);

  // Asked for after sharing: from then on there is somebody to keep in step with.
  const [asked, setAsked] = useState(0);
  useEffect(() => { if (asked) void check(); }, [asked]);
  return { check: () => setAsked((n) => n + 1) };
}
