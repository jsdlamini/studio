"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import { showToast } from "@wiserfiles/ui/toast";
import type { Assignment } from "@/lib/assignment-store";
import ChoiceQuestionForm, { type LibraryExercise } from "./choice-question-form";
import { formatDue } from "@/lib/due";

type Listed = Assignment & { marksHidden: boolean; total: number; solved: number; score: number | null; sitting: "none" | "writing" | "done"; state: "upcoming" | "open" | "late" | "closed" };
type Draft = {
  id: number | null; kind: Assignment["kind"]; instructions: string; maxMarks: string; title: string; opensAt: string; dueAt: string;
  allowLate: boolean; partMarks: boolean; timed: boolean; minutes: string; exerciseIds: number[];
};

const EMPTY: Draft = { id: null, kind: "code", instructions: "", maxMarks: "100", title: "", opensAt: "", dueAt: "", allowLate: false, partMarks: true, timed: false, minutes: "60", exerciseIds: [] };
const FIELD = "w-full rounded-md border border-input bg-background p-2 text-sm";
type Tab = "python" | "cpp" | "choice";
const languageName = (l: string) => (l === "choice" ? "Multiple choice" : l === "cpp" ? "C++" : "Python");
const tabOf = (e: LibraryExercise): Tab => (e.pick ? "choice" : e.language);
const marksText = (n: number) => plural(n, "mark");

/** An ISO time as the value a datetime-local field expects, in local time. */
function toField(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const fromField = (v: string) => (v ? new Date(v).toISOString() : null);

function when(a: Listed): string {
  if (a.state === "upcoming" && a.opensAt) return `Opens ${formatDue(a.opensAt)}`;
  if (!a.dueAt) return "No deadline";
  if (a.timeLimitMinutes !== null && a.state !== "closed") return `Closes ${formatDue(a.dueAt)}`;
  if (a.state === "closed") return `Closed ${formatDue(a.dueAt)}`;
  return `${a.state === "late" ? "Late, was due" : "Due"} ${formatDue(a.dueAt)}`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What is in it, for whoever marks it. */
function contents(a: Listed): string {
  if (a.kind === "report") return `Report, out of ${a.maxMarks}`;
  return `${a.timeLimitMinutes !== null ? `${plural(a.timeLimitMinutes, "minute")}, ` : ""}${plural(a.total, a.timeLimitMinutes !== null ? "question" : "exercise")}`;
}
/** What a student reads after the date. A test says nothing of marks until it closes. */
function progress(a: Listed): string {
  if (a.kind === "report") return a.score != null ? `Marked: ${a.score} out of ${a.maxMarks}` : a.solved ? "Report handed in" : "Report, not handed in yet";
  if (a.timeLimitMinutes === null) return `${a.solved} of ${a.total} solved`;
  if (a.sitting === "writing") return "Your time is running";
  if (a.sitting === "none") return a.state === "closed" ? "You didn't take it" : `${plural(a.timeLimitMinutes, "minute")} once you start`;
  return a.marksHidden ? "Handed in" : `${a.solved} of ${a.total} right`;
}
function openLabel(a: Listed): string {
  if (a.kind === "report") return a.solved || a.state === "closed" ? "View" : "Hand in";
  if (a.timeLimitMinutes !== null) return a.sitting === "writing" ? "Continue" : a.state === "open" && a.sitting === "none" ? "Start" : "View";
  return a.state === "closed" ? "View" : a.solved ? "Continue" : "Start";
}

export default function CourseAssignmentsPanel({ courseId, isTeacher, isAssistant = false }: { courseId: number; isTeacher: boolean; isAssistant?: boolean }) {
  // Assistants mark reports, but do code assignments the way students see them.
  const marks = (a: Listed) => isTeacher || (isAssistant && a.kind === "report");
  const [items, setItems] = useState<Listed[] | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/courses/assignments?courseId=${courseId}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      setItems(json.assignments);
      setError("");
    } catch (e) {
      setError((e instanceof Error && e.message) || "Assignments could not be loaded.");
    }
  }, [courseId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function edit(a: Listed) {
    const res = await fetch(`/api/courses/assignments/${a.id}`, { cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (!res.ok) return showToast(json?.error || "Could not open the assignment.", "error");
    setDraft({
      id: a.id, kind: a.kind, instructions: a.instructions, maxMarks: String(a.maxMarks ?? 100), title: a.title, opensAt: toField(a.opensAt), dueAt: toField(a.dueAt), allowLate: a.allowLate, partMarks: a.partMarks,
      timed: a.timeLimitMinutes !== null, minutes: String(a.timeLimitMinutes ?? 60),
      exerciseIds: json.exercises.map((e: { id: number }) => e.id),
    });
  }

  async function remove(a: Listed) {
    if (!window.confirm(`Delete "${a.title}"? Every student's work and marks for it are deleted too. This can't be undone.`)) return;
    const res = await fetch("/api/courses/assignments", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "delete", courseId, id: a.id }),
    });
    if (!res.ok) return showToast("Could not delete the assignment.", "error");
    showToast("Assignment deleted", "success");
    await load();
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Assignments</h2>
        {isTeacher && !draft ? <Button size="sm" onClick={() => setDraft(EMPTY)}>New assignment</Button> : null}
      </div>
      {draft ? (
        <AssignmentForm
          key={draft.id ?? "new"}
          courseId={courseId}
          initial={draft}
          onClose={() => setDraft(null)}
          onSaved={() => { setDraft(null); void load(); }}
        />
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p>
        : items === null ? <p className="text-xs text-muted-foreground">Loading…</p>
        : !items.length ? (draft ? null : <p className="text-xs text-muted-foreground">{isTeacher ? "No assignments yet. Set code exercises that are marked for you, or a report to mark on screen." : "No assignments yet."}</p>)
        : (
          <ul className="flex flex-col gap-2">
            {items.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-input px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{a.title}{a.timeLimitMinutes !== null ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-medium">Timed test</span> : null}</p>
                  <p className="text-xs text-muted-foreground">
                    {when(a)} · {marks(a) ? contents(a) : progress(a)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {isTeacher ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => void edit(a)}>Edit</Button>
                      <Button size="sm" variant="ghost" onClick={() => void remove(a)}>Delete</Button>
                    </>
                  ) : null}
                  <a href={`/course/${courseId}/assignment/${a.id}`} className="inline-flex h-8 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted">
                    {marks(a) ? "See the class" : openLabel(a)}
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

function AssignmentForm({ courseId, initial, onClose, onSaved }: { courseId: number; initial: Draft; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [library, setLibrary] = useState<LibraryExercise[] | null>(null);
  const [picked, setLanguage] = useState<Tab>("python");
  const [changing, setChanging] = useState<LibraryExercise | null>(null);
  const [search, setSearch] = useState("");
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  useEffect(() => {
    fetch(`/api/courses/assignments?library=${courseId}`, { cache: "no-store" })
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d) => {
        setLibrary(d.exercises);
        const first = (d.exercises as LibraryExercise[]).find((e) => e.id === initial.exerciseIds[0]);
        if (first) setLanguage(tabOf(first));
      })
      .catch(() => setError("The exercise library could not be loaded. Close this and try again."));
  }, [courseId, initial.exerciseIds]);

  const report = draft.kind === "report";
  const timed = draft.timed && !report;
  // Multiple choice is only for timed tests.
  const language = picked === "choice" && !timed ? "python" : picked;
  const byId = new Map((library ?? []).map((e) => [e.id, e]));
  const chosen = draft.exerciseIds.map((id) => byId.get(id)).filter((e): e is LibraryExercise => Boolean(e));
  const query = search.trim().toLowerCase();
  const shown = (library ?? []).filter((e) => tabOf(e) === language && (!query || `${e.title} ${e.statement}`.toLowerCase().includes(query)));

  function closeForm() {
    setWriting(false);
    setChanging(null);
  }

  function toggle(id: number) {
    set({ exerciseIds: draft.exerciseIds.includes(id) ? draft.exerciseIds.filter((x) => x !== id) : [...draft.exerciseIds, id] });
  }
  function move(index: number, by: number) {
    const next = [...draft.exerciseIds];
    const [id] = next.splice(index, 1);
    next.splice(index + by, 0, id);
    set({ exerciseIds: next });
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/courses/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", courseId, ...draft, maxMarks: Number(draft.maxMarks), timeLimitMinutes: timed ? Number(draft.minutes) || 0 : null, opensAt: fromField(draft.opensAt), dueAt: fromField(draft.dueAt) }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) return setError(json?.error || "Could not save the assignment.");
      showToast("Assignment saved", "success");
      onSaved();
    } catch {
      setError("Could not save. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const misplaced = timed ? 0 : chosen.filter((e) => e.pick).length;
  return (
    <div className="flex flex-col gap-4 rounded-lg border border-input p-4">
      {draft.id === null ? (
        <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
          <legend className="mb-1.5 text-sm font-medium">What do students hand in?</legend>
          {([["code", "Code exercises, marked by Studio"], ["report", "A report or paper, marked by you"]] as const).map(([kind, label]) => (
            <label key={kind} className="flex min-h-6 items-center gap-2 text-sm"><input type="radio" name="a-kind" checked={draft.kind === kind} onChange={() => set({ kind })} />{label}</label>
          ))}
        </fieldset>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="a-title">Name</Label>
        <Input id="a-title" value={draft.title} onChange={(e) => set({ title: e.target.value })} placeholder={report ? "e.g. Project report" : "e.g. Practical 3: loops"} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="a-open">Opens (empty means now)</Label>
          <Input id="a-open" type="datetime-local" value={draft.opensAt} onChange={(e) => set({ opensAt: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="a-due">{draft.timed ? "Closes" : "Deadline"}</Label>
          <Input id="a-due" type="datetime-local" value={draft.dueAt} onChange={(e) => set({ dueAt: e.target.value })} />
        </div>
      </div>
      {report ? null : (
        <div className="flex flex-col gap-2">
          <label className="flex min-h-6 items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={draft.timed} onChange={(e) => set({ timed: e.target.checked })} />
            <span>
              Make this a timed test
              <span className="block text-xs text-muted-foreground">Each student gets a countdown and their own order of questions. Their work is handed in when the time is up.</span>
            </span>
          </label>
          {draft.timed ? (
            <div className="ml-6 space-y-1.5">
              <Label htmlFor="a-minutes">Minutes for each student</Label>
              <Input id="a-minutes" type="number" min={1} max={600} className="w-28" value={draft.minutes} onChange={(e) => set({ minutes: e.target.value })} />
              <p className="text-xs text-muted-foreground">A student may start at any moment until it closes, but never writes past the closing time. Before it opens they see its name and time, not the questions. Marks are shown after it closes. You can give anyone extra time from the class page.</p>
            </div>
          ) : null}
        </div>
      )}
      {timed ? null : (
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.allowLate} onChange={(e) => set({ allowLate: e.target.checked })} />
          Accept work after the deadline and mark it as late
        </label>
      )}
      {report ? (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="a-instructions">Instructions</Label>
            <textarea id="a-instructions" rows={5} className={FIELD} value={draft.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="What to write about, how long it should be, and what you look for." />
            <p className="text-xs text-muted-foreground">Students hand in a PDF, or a LaTeX project from Studio.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="a-max">Marked out of</Label>
            <Input id="a-max" className="w-28" type="number" min={1} max={1000} value={draft.maxMarks} onChange={(e) => set({ maxMarks: e.target.value })} />
          </div>
        </>
      ) : <>
      <label className="flex min-h-6 items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={draft.partMarks} onChange={(e) => set({ partMarks: e.target.checked })} />
        <span>
          {timed ? "Give part marks for a partly right answer" : "Give part marks for passing some tests"}
          <span className="block text-xs text-muted-foreground">Turn this off for yes-or-no exercises, where a guess can pass some tests.{timed ? " In a multiple choice question with several right answers, each wrong pick takes a right one away." : ""}</span>
        </span>
      </label>

      <div>
        <p className="mb-2 text-sm font-semibold">{timed ? "Questions" : "Exercises"}{chosen.length ? `: ${chosen.length} chosen, ${marksText(chosen.reduce((n, e) => n + e.points, 0))}` : ""}</p>
        {chosen.length ? (
          <ol className="mb-3 flex flex-col divide-y divide-input rounded-lg border border-input">
            {chosen.map((e, i) => (
              <li key={e.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="min-w-0 truncate">{i + 1}. {e.title} <span className="text-xs text-muted-foreground">{languageName(tabOf(e))}, {marksText(e.points)}</span></span>
                <span className="flex shrink-0">
                  <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${e.title} up`}>↑</Button>
                  <Button size="sm" variant="ghost" disabled={i === chosen.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${e.title} down`}>↓</Button>
                  <Button size="sm" variant="ghost" onClick={() => toggle(e.id)}>Remove</Button>
                </span>
              </li>
            ))}
          </ol>
        ) : null}
        {misplaced ? <p role="alert" className="mb-3 text-sm text-destructive">Multiple choice questions only work in a timed test. Tick &quot;Make this a timed test&quot;, or remove {misplaced === 1 ? "the one" : `the ${misplaced}`} above.</p> : null}
        {(writing && language === "choice") || changing ? (
          <ChoiceQuestionForm
            key={changing?.id ?? "new"}
            courseId={courseId}
            question={changing}
            onClose={closeForm}
            onSaved={(q, another) => {
              setLibrary((l) => (changing ? (l ?? []).map((e) => (e.id === q.id ? q : e)) : [q, ...(l ?? [])]));
              if (!changing) setDraft((d) => ({ ...d, exerciseIds: [...d.exerciseIds, q.id] }));
              if (!another) closeForm();
            }}
          />
        ) : writing && language !== "choice" ? (
          <OwnExerciseForm
            courseId={courseId}
            language={language}
            onClose={() => setWriting(false)}
            onCreated={(e) => {
              setLibrary((l) => [e, ...(l ?? [])]);
              set({ exerciseIds: [...draft.exerciseIds, e.id] });
              setWriting(false);
            }}
          />
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {(["python", "cpp", ...(timed ? ["choice" as const] : [])] as const).map((l) => (
                <Button key={l} size="sm" variant={language === l ? "default" : "outline"} aria-pressed={language === l} onClick={() => setLanguage(l)}>{languageName(l)}</Button>
              ))}
              <Input className="min-w-40 flex-1" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={language === "choice" ? "Search questions" : "Search exercises"} aria-label={language === "choice" ? "Search questions" : "Search exercises"} />
              <Button size="sm" variant="outline" onClick={() => setWriting(true)}>{language === "choice" ? "Write a question" : "Write your own"}</Button>
            </div>
            <ul className="flex max-h-72 flex-col divide-y divide-input overflow-y-auto rounded-lg border border-input">
              {library === null && !error ? <li className="px-3 py-2 text-xs text-muted-foreground">Loading exercises…</li> : null}
              {shown.map((e) => (
                <li key={e.id} className="flex items-start hover:bg-muted">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 px-3 py-2">
                    <input type="checkbox" className="mt-1" checked={draft.exerciseIds.includes(e.id)} onChange={() => toggle(e.id)} />
                    <span className="min-w-0">
                      <span className="text-sm font-medium">{e.title}</span>{" "}
                      <span className="text-xs text-muted-foreground">{e.own ? "Yours" : e.difficulty}, {marksText(e.points)}</span>
                      <span className="line-clamp-2 block text-xs text-muted-foreground">{e.right ? `Right: ${e.right.map((i) => e.options?.[i].replaceAll("`", "")).join("; ")}` : e.statement.replace(/[`*]/g, "")}</span>
                    </span>
                  </label>
                  {e.pick ? <Button size="sm" variant="ghost" className="m-1 shrink-0" aria-label={`Change ${e.title}`} onClick={() => setChanging(e)}>Change</Button> : null}
                </li>
              ))}
              {library && !shown.length ? <li className="px-3 py-2 text-xs text-muted-foreground">{language === "choice" && !query ? "No multiple choice questions in this course yet. Write the first one." : "Nothing matches."}</li> : null}
            </ul>
          </>
        )}
      </div>
      </>}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex gap-2">
        <Button onClick={() => void save()} disabled={busy || ((writing || changing !== null) && !report)}>{busy ? "Saving…" : timed ? "Save test" : "Save assignment"}</Button>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

function OwnExerciseForm({ courseId, language, onClose, onCreated }: { courseId: number; language: "python" | "cpp"; onClose: () => void; onCreated: (e: LibraryExercise) => void }) {
  const [title, setTitle] = useState("");
  const [statement, setStatement] = useState("");
  const [starter, setStarter] = useState("");
  const [solution, setSolution] = useState("");
  const [points, setPoints] = useState("10");
  const [inputs, setInputs] = useState<string[]>([""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/courses/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create-exercise", courseId, language, title, statement, starter, solution, points: Number(points), inputs }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) return setError([json?.error || "Could not add the exercise.", json?.detail].filter(Boolean).join("\n"));
      showToast(`Added, with ${json.outputs.length} test${json.outputs.length === 1 ? "" : "s"}`, "success");
      onCreated(json);
    } catch {
      setError("Could not add it. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-input p-3">
      <p className="text-sm font-semibold">Your own {languageName(language)} exercise</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
        <div className="space-y-1.5"><Label htmlFor="o-title">Name</Label><Input id="o-title" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="o-points">Marks</Label><Input id="o-points" type="number" min={1} max={100} value={points} onChange={(e) => setPoints(e.target.value)} /></div>
      </div>
      <div className="space-y-1.5"><Label htmlFor="o-q">Question</Label><textarea id="o-q" rows={4} className={FIELD} value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="Say exactly what the program reads and what it prints." /></div>
      <div className="space-y-1.5"><Label htmlFor="o-start">Code students start with (optional)</Label><textarea id="o-start" rows={3} spellCheck={false} className={`${FIELD} font-mono`} value={starter} onChange={(e) => setStarter(e.target.value)} /></div>
      <div className="space-y-1.5">
        <Label htmlFor="o-sol">Your solution</Label>
        <textarea id="o-sol" rows={6} spellCheck={false} className={`${FIELD} font-mono`} value={solution} onChange={(e) => setSolution(e.target.value)} />
        <p className="text-xs text-muted-foreground">It is run once to work out the right answers, then thrown away. Students never see it.</p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Test inputs</legend>
        <p className="text-xs text-muted-foreground">Students see the first one as an example. Leave it empty if the program reads nothing.</p>
        {inputs.map((value, i) => (
          <div key={i} className="flex items-start gap-2">
            <textarea rows={2} spellCheck={false} aria-label={`Test input ${i + 1}`} className={`${FIELD} font-mono`} value={value} onChange={(e) => setInputs(inputs.map((x, j) => (j === i ? e.target.value : x)))} />
            {inputs.length > 1 ? <Button size="sm" variant="ghost" onClick={() => setInputs(inputs.filter((_, j) => j !== i))}>Remove</Button> : null}
          </div>
        ))}
        {inputs.length < 10 ? <Button size="sm" variant="outline" className="self-start" onClick={() => setInputs([...inputs, ""])}>Add another input</Button> : null}
      </fieldset>
      {error ? <pre role="alert" className="whitespace-pre-wrap text-xs text-destructive">{error}</pre> : null}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void create()} disabled={busy}>{busy ? "Running your solution…" : "Add exercise"}</Button>
        <Button size="sm" variant="outline" onClick={onClose}>Back to the library</Button>
      </div>
    </div>
  );
}
