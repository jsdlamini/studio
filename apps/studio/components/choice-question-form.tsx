"use client";

import { useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import { showToast } from "@wiserfiles/ui/toast";
import type { Exercise } from "@/lib/assignments";
import { MAX_OPTIONS } from "@/lib/multiple-choice";

export type LibraryExercise = Exercise & { statement: string; difficulty: string; right?: number[] };
type Row = { key: number; text: string; right: boolean };

const FIELD = "w-full rounded-md border border-input bg-background p-2 text-sm";
const blank = (): Row[] => [0, 1, 2, 3].map((key) => ({ key, text: "", right: false }));

/** Writes a multiple choice question, or changes one the lecturer wrote. */
export default function ChoiceQuestionForm({ courseId, question, onClose, onSaved }: {
  courseId: number; question: LibraryExercise | null; onClose: () => void; onSaved: (q: LibraryExercise, another: boolean) => void;
}) {
  const [statement, setStatement] = useState(question?.statement ?? "");
  const [rows, setRows] = useState<Row[]>(() => question?.options?.map((text, key) => ({ key, text, right: Boolean(question.right?.includes(key)) })) ?? blank());
  const [points, setPoints] = useState(String(question?.points ?? 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (key: number, patch: Partial<Row>) => {
    setError("");
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  async function save(another: boolean) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/courses/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save-choice", courseId, id: question?.id, statement, points: Number(points), options: rows.map(({ text, right }) => ({ text, right })) }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) return setError(json?.error || "Could not save the question.");
      showToast(json.remarked ? "Question saved. Answers already handed in are being marked again." : "Question saved", "success");
      onSaved(json, another);
      if (another) {
        setStatement("");
        setRows(blank());
        document.getElementById("c-q")?.focus();
      }
    } catch {
      setError("Could not save it. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-input p-3">
      <p className="text-sm font-semibold">{question ? "Change this question" : "New multiple choice question"}</p>
      <div className="space-y-1.5">
        <Label htmlFor="c-q">Question</Label>
        <textarea id="c-q" rows={4} className={FIELD} value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="e.g. What does this program print?" />
        <p className="text-xs text-muted-foreground">To show a program, put a line with ``` before it and another after it.</p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Answers</legend>
        <p className="text-xs text-muted-foreground">Tick the right one. If you tick more than one, students are told to choose every right answer. They see the answers in this order, and see which are right only after the test has closed.</p>
        {rows.map((r, i) => (
          <div key={r.key} className="flex items-center gap-2">
            <label className="flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 text-sm">
              <input type="checkbox" className="size-4" checked={r.right} onChange={(e) => change(r.key, { right: e.target.checked })} aria-label={`Answer ${i + 1} is right`} />Right
            </label>
            <textarea rows={Math.max(1, r.text.split("\n").length)} aria-label={`Answer ${i + 1}`} className={`${FIELD} min-w-0`} value={r.text} onChange={(e) => change(r.key, { text: e.target.value })} />
            {rows.length > 2 ? <Button size="sm" variant="ghost" aria-label={`Remove answer ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Remove</Button> : null}
          </div>
        ))}
        {rows.length < MAX_OPTIONS ? <Button size="sm" variant="outline" className="self-start" onClick={() => setRows([...rows, { key: Math.max(...rows.map((r) => r.key)) + 1, text: "", right: false }])}>Add another answer</Button> : null}
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor="c-points">Marks</Label>
        <Input id="c-points" type="number" min={1} max={100} className="w-28" value={points} onChange={(e) => setPoints(e.target.value)} />
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void save(false)} disabled={busy}>{busy ? "Saving…" : question ? "Save question" : "Add question"}</Button>
        {question ? null : <Button size="sm" variant="outline" onClick={() => void save(true)} disabled={busy}>Add and write another</Button>}
        <Button size="sm" variant="ghost" onClick={onClose}>{question ? "Cancel" : "Back to the list"}</Button>
      </div>
    </div>
  );
}
