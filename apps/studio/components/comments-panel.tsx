"use client";

// Comments and suggested changes, shown beside the text they are about.
import { useEffect, useRef, useState } from "react";
import { wordDiff } from "@/lib/comment-anchor";
import type { ProjectComment } from "@/lib/comment-store";
import type { Draft, Thread } from "./use-project-comments";
import css from "./side-panel.module.css";

const CLOSED = { resolved: "Resolved", accepted: "Accepted", rejected: "Turned down", open: "" } as const;

export function when(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const minutes = Math.round((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === now.toDateString()) return time;
  return `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })}, ${time}`;
}

const short = (words: string, max = 180) => {
  // One line break is only where the source line ends.
  const text = words.replace(/([^\n])\n(?!\n)[ \t]*/g, "$1 ");
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
};

function Change({ from, to }: { from: string; to: string }) {
  return (
    <p className={css.change}>
      {wordDiff(from, to).map((p, i) =>
        p.kind === "out" ? <del key={i}>{p.text}</del> : p.kind === "in" ? <ins key={i}>{p.text}</ins> : <span key={i}>{p.text}</span>
      )}
    </p>
  );
}

/** Grows with what is written in it. Ctrl+Enter sends. */
function Writing({ value, onChange, onSend, label, placeholder, focus, mono }: {
  value: string; onChange: (v: string) => void; onSend: () => void; label: string; placeholder?: string; focus?: boolean; mono?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 260)}px`;
  }, [value]);
  useEffect(() => { if (focus) ref.current?.focus(); }, [focus]);
  return (
    <textarea
      ref={ref} rows={2} className={mono ? `${css.input} ${css.mono}` : css.input} value={value} placeholder={placeholder} aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSend(); } }}
    />
  );
}

function Composer({ draft, onSend, onCancel }: { draft: Draft; onSend: (input: { body: string; replacement: string | null }) => Promise<boolean>; onCancel: () => void }) {
  const [mode, setMode] = useState<"comment" | "change">("comment");
  const [body, setBody] = useState("");
  const [words, setWords] = useState(draft.anchor.quote);
  const [busy, setBusy] = useState(false);
  const same = mode === "change" && words === draft.anchor.quote;
  const ready = !busy && (mode === "change" ? !same : Boolean(body.trim()));
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    await onSend({ body: body.trim(), replacement: mode === "change" ? words : null });
    setBusy(false);
  };
  return (
    <form className={css.composer} onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <div className={css.modes} role="group" aria-label="What to add">
        <button type="button" aria-pressed={mode === "comment"} onClick={() => setMode("comment")}>Comment</button>
        <button type="button" aria-pressed={mode === "change"} onClick={() => setMode("change")}>Suggest a change</button>
      </div>
      {mode === "comment" ? (
        <>
          <blockquote className={css.quote}>{short(draft.anchor.quote)}</blockquote>
          <Writing key="c" value={body} onChange={setBody} onSend={() => void send()} label="Your comment" placeholder="Write a comment" focus />
        </>
      ) : (
        <>
          <Writing key="w" value={words} onChange={setWords} onSend={() => void send()} label="The new words" focus mono />
          {same ? <p className={css.hint}>Edit the words above. Empty the box to suggest taking them out.</p> : <Change from={draft.anchor.quote} to={words} />}
          <Writing key="r" value={body} onChange={setBody} onSend={() => void send()} label="Reason" placeholder="Say why (optional)" />
        </>
      )}
      <div className={css.actions}>
        <button type="submit" className={css.main} disabled={!ready}>{busy ? "Sending" : mode === "change" ? "Send suggestion" : "Comment"}</button>
        <button type="button" className={css.plain} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

type Actions = {
  onReply: (id: number, body: string) => Promise<boolean>;
  onEdit: (id: number, body: string) => Promise<boolean>;
  onRemove: (id: number) => Promise<boolean>;
};

function Entry({ c, me, canDelete, onEdit, onRemove, children }: { c: ProjectComment; me: string; canDelete: boolean; children?: React.ReactNode } & Omit<Actions, "onReply">) {
  const [editing, setEditing] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const mine = c.userId === me;
  const save = async () => { if (editing?.trim() && (await onEdit(c.id, editing.trim()))) setEditing(null); };
  return (
    <div className={css.entry}>
      <p className={css.who}><strong>{mine ? "You" : c.author}</strong> <span>{when(c.createdAt)}</span></p>
      {children}
      {editing !== null ? (
        <>
          <Writing value={editing} onChange={setEditing} onSend={() => void save()} label="Edit your comment" focus />
          <div className={css.actions}>
            <button type="button" className={css.second} disabled={!editing.trim()} onClick={() => void save()}>Save</button>
            <button type="button" className={css.plain} onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </>
      ) : c.body ? <p className={css.body}>{c.body}</p> : null}
      {editing === null && (mine || canDelete) ? (
        <p className={css.small}>
          {asking ? (
            <>
              <span>Delete this{c.parentId === null ? " and its replies" : ""}?</span>
              <button type="button" onClick={() => void onRemove(c.id)}>Delete</button>
              <button type="button" onClick={() => setAsking(false)}>Keep</button>
            </>
          ) : (
            <>
              {mine && c.body ? <button type="button" onClick={() => setEditing(c.body)}>Edit</button> : null}
              <button type="button" onClick={() => setAsking(true)}>Delete</button>
            </>
          )}
        </p>
      ) : null}
    </div>
  );
}

function Card({ t, active, me, canEdit, canDeleteAny, onSelect, onStatus, onAccept, showFile, ...act }: {
  t: Thread; active: boolean; me: string; canEdit: boolean; canDeleteAny: boolean; showFile: boolean;
  onSelect: () => void; onStatus: (status: "resolved" | "rejected" | "open") => Promise<boolean>; onAccept: () => Promise<void>;
} & Actions) {
  const ref = useRef<HTMLElement>(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [active]);
  const change = t.replacement !== null;
  const open = t.status === "open";
  const words = t.place?.words ?? t.quote;
  const run = async (what: () => Promise<unknown>) => { setBusy(true); await what(); setBusy(false); };
  const send = async () => { if (reply.trim() && (await act.onReply(t.id, reply.trim()))) setReply(""); };
  return (
    <article ref={ref} className={[css.card, change ? css.suggestion : "", active ? css.active : "", open ? "" : css.closed].join(" ")} aria-label={`${change ? "Suggested change" : "Comment"} by ${t.author}`}>
      <Entry c={t} me={me} canDelete={canDeleteAny && active} onEdit={act.onEdit} onRemove={act.onRemove}>
        {/* The words lead back to their place in the text. */}
        <button type="button" className={css.place} onClick={onSelect} disabled={!t.place} title={t.place ? "Show in the text" : undefined}>
          {change ? <Change from={words} to={t.replacement!} /> : <span className={css.quote}>{short(words)}</span>}
        </button>
        {showFile ? <p className={css.hint}>In {t.place?.path ?? t.filePath}</p> : null}
        {open && !t.place ? <p className={css.hint}>These words are no longer in the paper.</p> : null}
        {open && change && t.place && words === t.replacement ? <p className={css.hint}>The paper already says this.</p>
          : open && change && t.place && t.changed ? <p className={css.hint}>The text was edited after this was suggested. Accepting replaces the words crossed out here.</p> : null}
      </Entry>
      {t.replies.map((r) => <Entry key={r.id} c={r} me={me} canDelete={canDeleteAny && active} onEdit={act.onEdit} onRemove={act.onRemove} />)}
      {open ? (
        <>
          {active || reply ? <Writing value={reply} onChange={setReply} onSend={() => void run(send)} label="Reply" placeholder="Reply" /> : null}
          <div className={css.actions}>
            {reply.trim() ? <button type="button" className={css.main} disabled={busy} onClick={() => void run(send)}>Reply</button> : (
              <>
                {change && canEdit ? (
                  <>
                    <button type="button" className={css.main} disabled={busy || !t.place} onClick={() => void run(onAccept)}>Accept</button>
                    <button type="button" className={css.second} disabled={busy} onClick={() => void run(() => onStatus("rejected"))}>Turn down</button>
                  </>
                ) : null}
                {!change && (canEdit || t.userId === me) ? <button type="button" className={css.second} disabled={busy} onClick={() => void run(() => onStatus("resolved"))}>Resolve</button> : null}
                {active ? null : <button type="button" className={css.plain} onClick={onSelect}>Reply</button>}
              </>
            )}
          </div>
        </>
      ) : (
        <div className={css.actions}>
          <span className={css.hint}>{CLOSED[t.status]} by {t.closedBy}</span>
          {canEdit || (!change && t.userId === me) ? <button type="button" className={css.plain} disabled={busy} onClick={() => void run(() => onStatus("open"))}>Reopen</button> : null}
        </div>
      )}
    </article>
  );
}

export function CommentsPanel({ threads, draft, activeId, me, canEdit, canDeleteAny, error, emails, onEmails, signedIn, onClose, onStart, onAdd, onCancel, onSelect, onStatus, onAccept, ...act }: {
  threads: Thread[]; draft: Draft | null; activeId: number | null; me: string; canEdit: boolean; canDeleteAny: boolean; error: string; signedIn: boolean;
  /** Whether new comments are emailed to this person. Null when they never are. */
  emails: boolean | null; onEmails: (on: boolean) => Promise<boolean>;
  onClose: () => void; onStart: () => void; onAdd: (input: { body: string; replacement: string | null }) => Promise<boolean>; onCancel: () => void;
  onSelect: (t: Thread) => void; onStatus: (id: number, status: "resolved" | "rejected" | "open") => Promise<boolean>; onAccept: (t: Thread) => Promise<void>;
} & Actions) {
  const [showClosed, setShowClosed] = useState(false);
  const open = threads.filter((t) => t.status === "open");
  const closed = threads.filter((t) => t.status !== "open").reverse();
  const files = new Set(open.map((t) => t.place?.path ?? t.filePath));
  const card = (t: Thread) => (
    <Card key={t.id} t={t} active={t.id === activeId} me={me} canEdit={canEdit} canDeleteAny={canDeleteAny} showFile={files.size > 1}
      onSelect={() => onSelect(t)} onStatus={(s) => onStatus(t.id, s)} onAccept={() => onAccept(t)} {...act} />
  );
  return (
    <section className={css.panel} aria-label="Comments">
      <header className={css.head}>
        <h2>Comments</h2>
        {signedIn && !draft ? <button type="button" className={css.second} onClick={onStart}>Add</button> : null}
        <button type="button" className={css.plain} onClick={onClose}>Close</button>
      </header>
      <div className={css.scroll}>
        {error ? <p className={css.error} role="alert">{error}</p> : null}
        {draft ? <Composer key={`${draft.filePath}:${draft.anchor.position}:${draft.anchor.quote}`} draft={draft} onSend={onAdd} onCancel={onCancel} /> : null}
        {open.map(card)}
        {!open.length && !draft ? (
          <div className={css.empty}>
            <p><strong>{signedIn ? "No open comments" : "Sign in to use comments"}</strong></p>
            <p>{signedIn ? "Select words in the text to comment on them or suggest a change. To ask your supervisor, invite them with Collaborate. They can comment without being able to edit." : "Comments are kept with your account, so that you and your supervisor see the same ones."}</p>
          </div>
        ) : null}
        {closed.length ? (
          <>
            <button type="button" className={css.fold} aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
              {showClosed ? "Hide" : "Show"} {closed.length} dealt with
            </button>
            {showClosed ? closed.map(card) : null}
          </>
        ) : null}
        {emails === null ? null : (
          <label className={css.emails}>
            <input type="checkbox" checked={emails} onChange={(e) => void onEmails(e.target.checked)} />
            Email me about new comments on my papers
          </label>
        )}
      </div>
    </section>
  );
}
