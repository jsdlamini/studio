"use client";

// The comments of the open project: fetched, kept on their words while the
// text changes, and saved.
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { anchorAt, findAnchor, MAX_QUOTE, type Anchor, type Span } from "@/lib/comment-anchor";
import type { CommentStatus, ProjectComment } from "@/lib/comment-store";
import { commentMarks, marksIn, offerComments, setMarks, type Mark } from "./comment-marks";

type FileEntry = { path: string; kind: string; content: string };
export type Draft = { filePath: string; anchor: Anchor };
export type Thread = ProjectComment & {
  replies: ProjectComment[];
  /** Where the words are now, or null when they are no longer in the project. */
  place: { path: string; span: Span; words: string } | null;
};

const API = "/api/project-comments";
const EVERY = 30_000;

export function useProjectComments({ projectId, signedIn, entries, activePath, getView, viewKey, open, offer, onOpen }: {
  projectId: string;
  signedIn: boolean;
  entries: FileEntry[];
  activePath: string;
  getView: () => EditorView | null;
  /** Changes when the editor is built again. */
  viewKey: number;
  open: boolean;
  /** Show the button over a selection. */
  offer: boolean;
  onOpen: () => void;
}) {
  const [data, setData] = useState<{ projectId: string; comments: ProjectComment[]; me: string; canEdit: boolean; canDeleteAny: boolean; emails: boolean | null } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const current = data?.projectId === projectId ? data : null;
  const comments = useMemo(() => current?.comments ?? [], [current]);
  const canEdit = current?.canEdit ?? false;
  const projectRef = useRef(projectId);

  useEffect(() => {
    projectRef.current = projectId;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(null);
    setActiveId(null);
    setError("");
  }, [projectId]);

  const refresh = useCallback(async () => {
    if (!projectId || !signedIn) return;
    try {
      const res = await fetch(`${API}?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store" });
      const json = await res.json();
      if (projectRef.current !== projectId) return;
      if (res.ok && Array.isArray(json.comments)) {
        setData((now) => (now?.projectId === projectId && JSON.stringify({ ...now, projectId: undefined }) === JSON.stringify({ ...json, projectId: undefined }) ? now : { ...json, projectId }));
      }
    } catch {
      // Tried again shortly.
    }
  }, [projectId, signedIn]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, EVERY);
    return () => clearInterval(timer);
  }, [refresh]);

  // Comments that were on screen are not emailed any more.
  const newest = useMemo(() => comments.reduce((top, c) => (c.userId === current?.me ? top : Math.max(top, c.id)), 0), [comments, current?.me]);
  const seenRef = useRef("");
  useEffect(() => {
    if (!open || !canEdit || !newest) return;
    const tell = () => {
      const key = `${projectId}:${newest}`;
      if (document.visibilityState !== "visible" || seenRef.current === key) return;
      seenRef.current = key;
      fetch(API, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, seen: newest }) }).catch(() => { seenRef.current = ""; });
    };
    tell();
    document.addEventListener("visibilitychange", tell);
    return () => document.removeEventListener("visibilitychange", tell);
  }, [open, canEdit, newest, projectId]);

  // Files that were renamed or split are searched too.
  const place = useCallback((c: ProjectComment): Thread["place"] => {
    const ordered = [...entries.filter((e) => e.path === c.filePath), ...entries.filter((e) => e.path !== c.filePath && /\.(tex|bib|txt|md)$/i.test(e.path))];
    for (const e of ordered) {
      if (e.kind !== "file") continue;
      const span = findAnchor(e.content, c);
      // In another file only the very same words count.
      if (span && (e.path === c.filePath || (c.quote.length >= 20 && e.content.slice(span.from, span.to) === c.quote))) return { path: e.path, span, words: e.content.slice(span.from, span.to) };
    }
    return null;
  }, [entries]);

  // Typing must not search every comment on every key.
  const [settled, setSettled] = useState<{ place: typeof place; comments: ProjectComment[] }>({ place, comments });
  useEffect(() => {
    const timer = setTimeout(() => setSettled({ place, comments }), settled.comments === comments ? 500 : 0);
    return () => clearTimeout(timer);
  }, [place, comments, settled.comments]);

  const threads = useMemo<Thread[]>(() => {
    const order = new Map(entries.map((e, i) => [e.path, i]));
    return settled.comments
      .filter((c) => c.parentId === null)
      .map((c) => ({ ...c, replies: settled.comments.filter((r) => r.parentId === c.id), place: c.status === "open" ? settled.place(c) : null }))
      .sort((a, b) => {
        const at = (t: Thread) => (t.place ? (order.get(t.place.path) ?? 0) * 1e8 + t.place.span.from : 1e15);
        return at(a) - at(b) || a.id - b.id;
      });
    // Entries only give the order of files here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);
  const openThreads = useMemo(() => threads.filter((t) => t.status === "open"), [threads]);

  // Put the marks in the text. A mark that is already there and still has its
  // words follows the typing by itself, so it is left where it is.
  const showMarks = useEffectEvent(() => {
    const view = getView();
    if (!view) return;
    const doc = view.state.doc.toString();
    const standing = new Map(marksIn(view.state).map((m) => [m.id, m]));
    const moved: { id: number; filePath: string; anchor: Anchor }[] = [];
    const marks: Mark[] = [];
    for (const t of openThreads) {
      const mark = standing.get(t.id);
      const kept = mark && mark.from < mark.to ? mark : null;
      const found = t.filePath === activePath || t.place?.path === activePath ? findAnchor(doc, t) : null;
      const span = found && doc.slice(found.from, found.to) === t.quote ? found : kept ?? found;
      if (!span) continue;
      marks.push({ id: t.id, from: span.from, to: span.to, kind: t.replacement === null ? "comment" : "change", title: `${t.author}: ${t.body || "suggests a change"}`, active: t.id === activeId });
      if (canEdit && (doc.slice(span.from, span.to) !== t.quote || t.filePath !== activePath) && span.to - span.from <= MAX_QUOTE) {
        moved.push({ id: t.id, filePath: activePath, anchor: anchorAt(doc, span) });
      }
    }
    view.dispatch({ effects: setMarks.of(marks) });
    if (!moved.length) return;
    // The words were edited here: remember them as they are now.
    const now = new Map(moved.map((m) => [m.id, m]));
    setData((d) => (d ? { ...d, comments: d.comments.map((c) => { const m = now.get(c.id); return m ? { ...c, filePath: m.filePath, ...m.anchor } : c; }) } : d));
    void fetch(API, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, moves: moved }) }).catch(() => { /* saved with the next edit */ });
  });
  const documentKey = `${projectId}:${activePath}`;
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { showMarks(); }, [openThreads, activeId, documentKey, viewKey]);

  // The words that a new comment is about, taken from the selection or, with
  // nothing selected, from the line the cursor is on.
  const start = useEffectEvent(() => {
    const view = getView();
    if (!view || !activePath) return;
    onOpen();
    const { from, to } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    let [a, b] = from === to ? [line.from, line.to] : [from, to];
    const text = view.state.sliceDoc(a, b);
    a += text.length - text.trimStart().length;
    b -= text.length - text.trimEnd().length;
    if (a >= b) { setError("Select the words you want to comment on first."); setDraft(null); return; }
    if (b - a > MAX_QUOTE) { setError("That is too much text for one comment. Select about a page or less."); setDraft(null); return; }
    setError("");
    setActiveId(null);
    setDraft({ filePath: activePath, anchor: anchorAt(view.state.doc.toString(), { from: a, to: b }) });
  });

  // Not while a comment is being written about the words.
  const offering = offer && !draft;
  const offerRef = useRef(offering);
  useEffect(() => {
    offerRef.current = offering;
    getView()?.dispatch({ effects: offerComments.of(offering) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offering, viewKey]);
  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);
  const startRef = useRef<() => void>(() => undefined);
  useEffect(() => { startRef.current = () => start(); }, []);
  const extension = useMemo(
    // Someone who is only editing keeps the PDF: a click opens a comment when
    // the comments are already on screen.
    // eslint-disable-next-line react-hooks/refs
    () => commentMarks({ offered: () => offerRef.current, onAdd: () => startRef.current(), onOpen: (id) => { if (openRef.current) setActiveId(id); } }),
    []
  );

  const save = async (method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>): Promise<boolean> => {
    setError("");
    try {
      const res = method === "DELETE"
        ? await fetch(`${API}?projectId=${encodeURIComponent(projectId)}&id=${body.id}`, { method })
        : await fetch(API, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, ...body }) });
      if (!res.ok) setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error || "That didn't save. Try again.");
      await refresh();
      return res.ok;
    } catch {
      setError("That didn't save. Check your connection and try again.");
      return false;
    }
  };

  return {
    threads, openCount: comments.filter((c) => c.parentId === null && c.status === "open").length, me: current?.me ?? "", canEdit, canDeleteAny: current?.canDeleteAny ?? false,
    emails: current?.emails ?? null, setEmails: (on: boolean) => save("PATCH", { emails: on }),
    ready: Boolean(current), draft, activeId, error, extension, refresh,
    start: () => startRef.current(), setActiveId, cancelDraft: () => setDraft(null),
    add: async (input: { body: string; replacement: string | null }) => {
      if (!draft) return false;
      const ok = await save("POST", { ...draft, ...input });
      if (ok) setDraft(null);
      return ok;
    },
    reply: (parentId: number, body: string) => save("POST", { parentId, body }),
    setStatus: (id: number, status: CommentStatus) => save("PATCH", { id, status }),
    edit: (id: number, body: string) => save("PATCH", { id, body }),
    remove: (id: number) => save("DELETE", { id }),
  };
}
