"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import type { Teaching } from "@/components/use-teaching";
import type { Question, Reply } from "@/lib/course-teaching";

export type AskAbout = { materialId: number; title: string; code: string } | null;
const FIELD = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

/** One answer helps everyone: students ask, and answer each other, without
 *  their names showing to classmates. */
export default function CourseQuestions({ teaching, staff, readOnly = false, about, onAskedAbout }: { teaching: Teaching; staff: boolean; /** The course is closed. */ readOnly?: boolean; about: AskAbout; onAskedAbout: () => void }) {
  const { data, busy, post } = teaching;
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => { if (about) { box.current?.scrollIntoView({ block: "center" }); box.current?.focus(); } }, [about]);
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const open = data.questions.filter((q) => !q.answer).length;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Questions{staff && open ? ` (${open} to answer)` : ""}</h2>
      {staff || readOnly ? null : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void post({ action: "ask", body: text, materialId: about?.materialId, code: about?.code }, "Question sent").then((ok) => { if (ok) { setText(""); onAskedAbout(); } });
          }}
        >
          <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} rows={text || about ? 3 : 1} maxLength={2000} aria-label="Ask a question" placeholder="Ask a question. Classmates see it without your name." className={FIELD} />
          {about ? (
            <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
              About {about.title}{about.code ? ", with your code" : ""}
              <button type="button" className="underline underline-offset-4" onClick={onAskedAbout}>Remove</button>
            </p>
          ) : null}
          {text.trim() ? <Button type="submit" disabled={busy} className="self-start">Send question</Button> : null}
        </form>
      )}
      {data.questions.length ? (
        <ul className="flex flex-col divide-y divide-input">
          {data.questions.map((q) => <Item key={q.id} q={q} staff={staff} readOnly={readOnly} busy={busy} post={post} />)}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{staff ? "Questions from students appear here. Your answer goes to the whole class." : readOnly ? "Nobody asked anything." : "Nobody has asked anything yet. You can answer a classmate here too."}</p>}
    </div>
  );
}

function Item({ q, staff, readOnly, busy, post }: { q: Question; staff: boolean; readOnly: boolean; busy: boolean; post: Teaching["post"] }) {
  const [answer, setAnswer] = useState<string | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <p className="text-sm font-medium whitespace-pre-wrap break-words">{q.body}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {q.asker || (q.mine ? "You" : "A classmate")}{q.about ? `, about ${q.about}` : ""}
      </p>
      {q.code ? (
        <details className="mt-1.5 text-sm">
          <summary className="cursor-pointer text-muted-foreground">See the code</summary>
          <pre className="mt-1.5 max-h-72 overflow-auto rounded-md bg-muted p-3 font-mono text-[13px]">{q.code}</pre>
        </details>
      ) : null}
      {q.answer && answer === null ? <p className="mt-2 border-l-2 border-primary pl-3 text-sm whitespace-pre-wrap break-words">{q.answer}</p> : null}
      {answer !== null ? (
        <form className="mt-2 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void post({ action: "answer", id: q.id, answer }, "The class can see your answer").then((ok) => { if (ok) setAnswer(null); }); }}>
          <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={3} maxLength={5000} aria-label="Your answer" autoFocus className={FIELD} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || !answer.trim()}>Send answer</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAnswer(null)}>Cancel</Button>
          </div>
        </form>
      ) : null}
      {q.replies.length ? (
        <ul className="mt-2 flex flex-col gap-2">
          {q.replies.map((r) => <ReplyItem key={r.id} r={r} canThank={!readOnly && (staff || q.mine) && !r.mine} staff={staff} readOnly={readOnly} busy={busy} post={post} />)}
        </ul>
      ) : null}
      {reply !== null ? (
        <form className="mt-2 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void post({ action: "reply", id: q.id, body: reply }, "Thank you. The class can see your answer").then((ok) => { if (ok) setReply(null); }); }}>
          <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} maxLength={3000} aria-label="Your answer" autoFocus className={FIELD} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || !reply.trim()}>Send answer</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setReply(null)}>Cancel</Button>
          </div>
        </form>
      ) : !staff && !readOnly && !q.mine && answer === null ? (
        <Button size="sm" variant="outline" className="mt-2" onClick={() => setReply("")}>Help a classmate</Button>
      ) : null}
      {answer === null && !readOnly && (staff || q.mine) ? (
        <div className="mt-1.5 flex gap-1">
          {staff ? <Button size="sm" variant={q.answer ? "ghost" : "outline"} onClick={() => setAnswer(q.answer)}>{q.answer ? "Change answer" : "Answer"}</Button> : null}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm("Delete this question?")) void post({ action: "delete-question", id: q.id }); }}>Delete question</Button>
        </div>
      ) : null}
    </li>
  );
}

function ReplyItem({ r, canThank, staff, readOnly, busy, post }: { r: Reply; canThank: boolean; staff: boolean; readOnly: boolean; busy: boolean; post: Teaching["post"] }) {
  return (
    <li className="rounded-lg px-3 py-2.5 text-sm" style={{ background: r.helpful ? "var(--tint, var(--surface-soft))" : "var(--surface-soft)" }}>
      <p className="whitespace-pre-wrap break-words">{r.body}</p>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
        <span>{r.author || (r.mine ? "Your answer" : "A classmate")}{r.helpful ? (r.mine ? ". It helped." : ". Marked as helpful.") : ""}</span>
        {canThank ? (
          <button type="button" disabled={busy} className="min-h-8 font-semibold text-foreground underline underline-offset-4" onClick={() => void post({ action: "helpful", id: r.id, helpful: !r.helpful })}>{r.helpful ? "Not helpful after all" : "This helped"}</button>
        ) : null}
        {!readOnly && (staff || r.mine) ? (
          <button type="button" disabled={busy} className="min-h-8 underline underline-offset-4" onClick={() => { if (window.confirm("Delete this answer?")) void post({ action: "delete-reply", id: r.id }); }}>Delete</button>
        ) : null}
      </p>
    </li>
  );
}
