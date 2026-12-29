"use client";

// When a course runs: always, or in cycles of any length. The lecturer opens
// it, closes it, and starts the next cycle with a new class.
import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@wiserfiles/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@wiserfiles/ui/dialog";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import { showToast } from "@wiserfiles/ui/toast";
import {
  addDays, addMonths, cycleName, dayValue, daysToMove, describeState, draftOf, draftProblem, isDay, nextCycle, periodPayload,
  type CourseDates, type CourseTiming, type PeriodDraft,
} from "@/lib/course-period";
import type { Cycle } from "@/lib/course-period-store";

const noChanges = () => () => undefined;
/** The dates are written in the browser, which knows the reader's time zone. */
export function CycleState({ timing }: { timing: CourseDates }) {
  return <>{useSyncExternalStore(noChanges, () => describeState(timing), () => "")}</>;
}

const LENGTHS: [string, (first: string) => string][] = [
  ["1 week", (d) => addDays(d, 6)],
  ["1 month", (d) => addMonths(d, 1)],
  ["2 months", (d) => addMonths(d, 2)],
  ["6 months", (d) => addMonths(d, 6)],
  ["1 year", (d) => addMonths(d, 12)],
];

export function PeriodFields({ draft, onChange, id, named = false }: { draft: PeriodDraft; onChange: (draft: PeriodDraft) => void; id: string; /** Ask for a name and first day even when it never closes. */ named?: boolean }) {
  // The name follows the dates until the lecturer writes their own.
  const set = (change: Partial<PeriodDraft>) => {
    const next = { ...draft, ...change };
    if (change.name === undefined && draft.name === (draft.always ? "" : cycleName(draft.first, draft.last))) next.name = next.always ? "" : cycleName(next.first, next.last);
    onChange(next);
  };
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-1 text-sm font-medium">When it is open</legend>
        {([[true, "Always, with no last day"], [false, "Between two days"]] as const).map(([always, label]) => (
          <label key={label} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
            <input type="radio" name={`${id}-when`} checked={draft.always === always} onChange={() => set({ always, first: draft.first || (always ? "" : dayValue(new Date())) })} />
            {label}
          </label>
        ))}
      </fieldset>
      {!draft.always || named ? (
        <div className="flex gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor={`${id}-first`}>First day</Label>
            <Input id={`${id}-first`} type="date" value={draft.first} onChange={(e) => set({ first: e.target.value })} />
          </div>
          {draft.always ? null : (
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor={`${id}-last`}>Last day</Label>
              <Input id={`${id}-last`} type="date" value={draft.last} min={draft.first || undefined} onChange={(e) => set({ last: e.target.value })} />
            </div>
          )}
        </div>
      ) : null}
      {!draft.always && isDay(draft.first) ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Set the last day by length">
          {LENGTHS.map(([label, end]) => (
            <Button key={label} type="button" size="sm" variant="outline" aria-pressed={draft.last === end(draft.first)} className="aria-pressed:border-primary aria-pressed:bg-muted" onClick={() => set({ last: end(draft.first) })}>{label}</Button>
          ))}
        </div>
      ) : null}
      {!draft.always || named ? (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-name`}>Name of this cycle</Label>
          <Input id={`${id}-name`} value={draft.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Semester 1, 2027" />
        </div>
      ) : null}
    </div>
  );
}

async function send(body: Record<string, unknown>): Promise<{ error?: string; courseId?: number }> {
  try {
    const res = await fetch("/api/courses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    return res.ok ? json ?? {} : { error: json?.error || "That didn't work. Try again." };
  } catch {
    return { error: "That didn't work. Check your connection and try again." };
  }
}

type Props = { course: { id: number; code: string }; timing: CourseTiming; earlier: Cycle | null; later: Cycle[] };

export default function CourseCycle({ course, timing, earlier, later }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"dates" | "new" | null>(null);
  const { state } = timing;

  async function now(action: "open-now" | "close-now") {
    const ask = action === "close-now"
      ? "Close this course now? Nobody new can join, and students can't hand in work. They can still read the notes and see their marks. You can open it again."
      : state === "upcoming"
        ? `Open this course to students now?${earlier?.state === "open" ? " The cycle before it closes." : ""}`
        : "Open this course again for the same students? It stays open until you close it or set a last day.";
    if (!window.confirm(ask)) return;
    setBusy(true);
    const { error } = await send({ action, courseId: course.id });
    setBusy(false);
    showToast(error ?? (action === "open-now" ? "The course is open" : "The course is closed"), error ? "error" : "success");
    if (!error) router.refresh();
  }

  const link = (c: Cycle) => <Link key={c.id} href={`/course/${c.id}`} className="font-medium underline underline-offset-4">{c.name || "with no name"}</Link>;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2>When this course runs</h2>
        <p className="mt-1 text-sm"><strong className="font-semibold"><CycleState timing={timing} /></strong>{timing.name ? `. This cycle is ${timing.name}.` : ""}</p>
        {state === "upcoming" ? <p className="mt-0.5 text-sm text-muted-foreground">Only lecturers and assistants can see it until then, so you have time to prepare.</p> : null}
        {earlier || later.length ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {earlier ? <>Cycle before: {link(earlier)}. </> : null}
            {later.length ? <>Cycle after: {later.map((c, i) => <span key={c.id}>{i ? ", " : ""}{link(c)}</span>)}.</> : null}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {state === "open" ? null : <Button size="sm" disabled={busy} onClick={() => void now("open-now")}>{state === "upcoming" ? "Open now" : "Open again"}</Button>}
        {state === "upcoming" ? null : <Button size="sm" variant={state === "open" && !later.length ? "default" : "outline"} onClick={() => setDialog("new")}>Start a new cycle</Button>}
        <Button size="sm" variant="outline" onClick={() => setDialog("dates")}>Change dates</Button>
        {state === "open" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void now("close-now")}>Close now</Button> : null}
      </div>
      {dialog === "dates" ? <DatesDialog course={course} timing={timing} onClose={() => setDialog(null)} /> : null}
      {dialog === "new" ? <NewCycleDialog course={course} timing={timing} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function DatesDialog({ course, timing, onClose }: { course: Props["course"]; timing: CourseTiming; onClose: () => void }) {
  const router = useRouter();
  const [draft, setDraft] = useState(() => draftOf(timing));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const hides = timing.state !== "upcoming" && isDay(draft.first) && draft.first > dayValue(new Date());

  async function save() {
    const problem = draftProblem(draft);
    if (problem) return setError(problem);
    setBusy(true);
    const result = await send({ action: "set-period", courseId: course.id, period: periodPayload(draft) });
    setBusy(false);
    if (result.error) return setError(result.error);
    showToast("Dates saved", "success");
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Change dates</DialogTitle>
          <DialogDescription>The course opens and closes by itself on these days.</DialogDescription>
        </DialogHeader>
        <PeriodFields id="dates" draft={draft} named={Boolean(timing.name || timing.opensAt)} onChange={(d) => { setDraft(d); setError(""); }} />
        {hides ? <p className="text-sm">Students can&apos;t see the course until the first day.</p> : null}
        {error ? <p role="alert" className="text-sm font-semibold text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save dates"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Dated = { title: string; opensAt: string | null; dueAt: string | null };

function NewCycleDialog({ course, timing, onClose }: { course: Props["course"]; timing: CourseTiming; onClose: () => void }) {
  const [draft, setDraft] = useState(() => nextCycle(timing));
  const [work, setWork] = useState<Dated[]>([]);
  const [began, setBegan] = useState(() => draftOf(timing).first);
  const [keepStaff, setKeepStaff] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    fetch(`/api/courses/assignments?courseId=${course.id}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((json) => {
      if (gone) return;
      const list = ((json?.assignments ?? []) as Dated[]).filter((a) => a.dueAt || a.opensAt).sort((a, b) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));
      setWork(list);
      // A course without a first day is taken to have begun with its first dated work.
      const first = list.flatMap((a) => [a.opensAt, a.dueAt]).filter((d): d is string => Boolean(d)).sort()[0];
      if (first) setBegan((day) => day || dayValue(new Date(first)));
    }).catch(() => undefined);
    return () => { gone = true; };
  }, [course.id]);

  const move = isDay(began) && isDay(draft.first) ? daysToMove(began, draft.first) : 0;
  const example = work.find((a) => a.dueAt);
  const show = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const dueDay = (a: Dated) => dayValue(new Date(a.dueAt!));
  const outside = draft.always || !isDay(draft.last) ? 0 : work.filter((a) => a.dueAt && addDays(dueDay(a), move) > draft.last).length;

  async function start() {
    const problem = draftProblem(draft) || (work.length && !isDay(began) ? "Choose the day the last cycle began." : "");
    if (problem) return setError(problem);
    setBusy(true);
    const result = await send({ action: "new-cycle", courseId: course.id, period: periodPayload(draft), days: move, keepStaff });
    if (result.error) {
      setBusy(false);
      return setError(result.error);
    }
    window.location.assign(`/course/${result.courseId}`);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Start a new cycle of {course.code}</DialogTitle>
          <DialogDescription>You get a new class with a new link and empty groups. Notes, assignments and starter projects are copied. The students, work and marks of this cycle stay here.</DialogDescription>
        </DialogHeader>
        <PeriodFields id="cycle" named draft={draft} onChange={(d) => { setDraft(d); setError(""); }} />
        {work.length ? (
          <div className="space-y-2 rounded-lg bg-muted p-3 text-sm">
            <p className="font-medium">Due dates move with the first day</p>
            {timing.opensAt ? null : (
              <div className="space-y-1.5">
                <Label htmlFor="cycle-began">This cycle began on</Label>
                <Input id="cycle-began" type="date" value={began} onChange={(e) => { setBegan(e.target.value); setError(""); }} />
              </div>
            )}
            {example && isDay(draft.first) && isDay(began) ? <p>{example.title}: {show(dueDay(example))} becomes {show(addDays(dueDay(example), move))}.</p> : null}
            {outside ? <p role="status" className="font-medium">{outside === 1 ? "One due date falls" : `${outside} due dates fall`} after the last day. Change {outside === 1 ? "it" : "them"} before the cycle opens.</p> : null}
          </div>
        ) : null}
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={keepStaff} onChange={(e) => setKeepStaff(e.target.checked)} />
          Keep the same lecturers and assistants
        </label>
        {timing.state === "open" ? <p className="text-sm text-muted-foreground">This cycle closes when the new one opens, unless it ends sooner.</p> : null}
        {error ? <p role="alert" className="text-sm font-semibold text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void start()} disabled={busy}>{busy ? "Copying…" : "Start the new cycle"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
