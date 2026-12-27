"use client";

import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@wiserfiles/ui/button";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import type { Teaching } from "@/components/use-teaching";
import { nextSession } from "@/lib/course-notes";
import type { Session } from "@/lib/course-teaching";
import { formatDue } from "@/lib/due";

type Draft = { id: number; title: string; link: string; date: string; time: string; minutes: string; weekly: boolean; until: string };

const pad = (n: number) => String(n).padStart(2, "0");
const dayField = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function newDraft(last?: Session): Draft {
  const d = new Date(Date.now() + 3_600_000);
  // The same room is used again and again, so offer the last link.
  return { id: 0, title: "", link: last?.link ?? "", date: dayField(d), time: `${pad(d.getHours())}:00`, minutes: "60", weekly: false, until: "" };
}

function toDraft(s: Session): Draft {
  const d = new Date(s.startsAt);
  return { id: s.id, title: s.title, link: s.link, date: dayField(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}`, minutes: String(s.minutes), weekly: s.weekly, until: s.until ? dayField(new Date(s.until)) : "" };
}

/** Online classes: one link, on any service, with the time it opens. */
export default function CourseLive({ teaching, isTeacher }: { teaching: Teaching; isTeacher: boolean }) {
  const { data, busy, post } = teaching;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    // The clock belongs to the browser, and "on now" must appear by itself.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 20_000);
    return () => clearInterval(timer);
  }, []);
  if (!data || !now) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const coming = data.sessions
    .flatMap((s) => { const next = nextSession(s, now); return next ? [{ ...s, ...next }] : []; })
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const ok = await post({
      action: "save-session", id: draft.id, title: draft.title, link: draft.link,
      startsAt: new Date(`${draft.date}T${draft.time}`).toISOString(), minutes: Number(draft.minutes),
      weekly: draft.weekly, until: draft.weekly && draft.until ? new Date(`${draft.until}T23:59:59`).toISOString() : null,
    }, draft.id ? "Class changed" : "Class added. Students see it now.");
    if (ok) setDraft(null);
  }
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Online classes</h2>
        {isTeacher && !draft ? <Button size="sm" onClick={() => setDraft(newDraft(data.sessions.at(-1)))}>Add a class</Button> : null}
      </div>
      {draft ? (
        <form onSubmit={(e) => void save(e)} className="flex flex-col gap-3 rounded-lg border border-input p-3">
          <div className="space-y-1.5">
            <Label htmlFor="live-link">Link to the meeting</Label>
            <Input id="live-link" value={draft.link} onChange={(e) => set({ link: e.target.value })} placeholder="Paste it from Google Meet, Zoom, Teams or another service" autoFocus required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="live-title">Name (optional)</Label>
            <Input id="live-title" value={draft.title} onChange={(e) => set({ title: e.target.value })} placeholder="For example, Lecture on loops" />
          </div>
          <div className="flex flex-wrap gap-3">
            <div className="min-w-36 flex-1 space-y-1.5"><Label htmlFor="live-date">Day</Label><Input id="live-date" type="date" value={draft.date} onChange={(e) => set({ date: e.target.value })} required /></div>
            <div className="min-w-28 flex-1 space-y-1.5"><Label htmlFor="live-time">Starts</Label><Input id="live-time" type="time" value={draft.time} onChange={(e) => set({ time: e.target.value })} required /></div>
            <div className="min-w-28 flex-1 space-y-1.5"><Label htmlFor="live-minutes">Minutes</Label><Input id="live-minutes" type="number" min={5} max={600} value={draft.minutes} onChange={(e) => set({ minutes: e.target.value })} required /></div>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={draft.weekly} onChange={(e) => set({ weekly: e.target.checked })} />Every week</label>
            {draft.weekly ? <label className="flex items-center gap-2 text-sm">until <Input type="date" className="w-auto" value={draft.until} min={draft.date} onChange={(e) => set({ until: e.target.value })} aria-label="Last day" /></label> : null}
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>{draft.id ? "Save changes" : "Add class"}</Button>
            <Button type="button" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
          </div>
        </form>
      ) : null}
      {coming.length ? (
        <ul className="flex flex-col divide-y divide-input">
          {coming.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{s.title}</p>
                <p className="text-sm text-muted-foreground">
                  {s.live && now >= s.start ? `On now, until ${s.end.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : formatDue(s.start.toISOString(), now).replace(/^t/, "T")}
                  {s.weekly ? ", every week" : ""}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {isTeacher ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setDraft(toDraft(s))}>Edit</Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm(`Delete "${s.title}"?`)) void post({ action: "delete-session", id: s.id }, "Class deleted"); }}>Delete</Button>
                  </>
                ) : null}
                <a href={s.link} target="_blank" rel="noreferrer" className={buttonVariants({ variant: s.live ? "default" : "outline" })}>{s.live ? "Join now" : "Open link"}</a>
              </div>
            </li>
          ))}
        </ul>
      ) : draft ? null : (
        <p className="text-sm text-muted-foreground">{isTeacher ? "Add the link once. Students get a Join button when the class starts." : "No online classes planned."}</p>
      )}
    </div>
  );
}
