"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import type { Teaching } from "@/components/use-teaching";
import type { Question } from "@/lib/course-teaching";

export type AskAbout = { materialId: number; title: string; code: string } | null;
const FIELD = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

/** One answer helps everyone: students ask without their name showing to
 *  classmates, and the whole class sees the reply. */
export default function CourseQuestions({ teaching, staff, about, onAskedAbout }: { teaching: Teaching; staff: boolean; about: AskAbout; onAskedAbout: () => void }) {
  const { data, busy, post } = teaching;
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => { if (about) { box.current?.scrollIntoView({ block: "center" }); box.current?.focus(); } }, [about]);
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const open = data.questions.filter((q) => !q.answer).length;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Questions{staff && open ? ` (${open} to answer)` : ""}</h2>
      {staff ? null : (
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
          {data.questions.map((q) => <Item key={q.id} q={q} staff={staff} busy={busy} post={post} />)}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{staff ? "Questions from students appear here. Your answer goes to the whole class." : "Nobody has asked anything yet."}</p>}
    </div>
  );
}

function Item({ q, staff, busy, post }: { q: Question; staff: boolean; busy: boolean; post: Teaching["post"] }) {
  const [answer, setAnswer] = useState<string | null>(null);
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
      ) : staff || q.mine ? (
        <div className="mt-1.5 flex gap-1">
          {staff ? <Button size="sm" variant={q.answer ? "ghost" : "outline"} onClick={() => setAnswer(q.answer)}>{q.answer ? "Change answer" : "Answer"}</Button> : null}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm("Delete this question?")) void post({ action: "delete-question", id: q.id }); }}>Delete</Button>
        </div>
      ) : null}
    </li>
  );
}
