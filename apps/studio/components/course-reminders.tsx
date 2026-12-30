"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, buttonVariants } from "@wiserfiles/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@wiserfiles/ui/dialog";
import { cn } from "@wiserfiles/shared/utils";
import { showToast } from "@wiserfiles/ui/toast";
import type { CourseReminders as CourseSide } from "@/lib/reminders";

const LINK = cn(buttonVariants({ variant: "outline" }), "max-sm:h-10");
type Data = { mine: { emails: boolean; calendar: string }; course: CourseSide | null };

/** One line on the course page: the calendar link and emails for a student,
 *  and for the lecturer, whether the class gets them. */
export default function CourseReminders({ courseId, isTeacher, isStudent, onChanged }: { courseId: number; isTeacher: boolean; isStudent: boolean; onChanged: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState(false);
  const [example, setExample] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/reminders?courseId=${courseId}`, { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? ((await res.json().catch(() => null)) as Data | null) : null;
    if (json) setData(json);
    setFailed(!json);
  }, [courseId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isTeacher || open) void load();
  }, [load, isTeacher, open]);

  async function post(body: Record<string, unknown>, done: (json: Record<string, unknown>) => string) {
    setBusy(true);
    const res = await fetch("/api/reminders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId, ...body }) }).catch(() => null);
    const json = await res?.json().catch(() => null);
    if (res?.ok) showToast(done(json ?? {}), "success");
    else showToast(json?.error || "That didn't work. Try again.", "error");
    await load();
    onChanged();
    setBusy(false);
  }

  const course = data?.course;
  const webcal = data?.mine.calendar.replace(/^https?:/, "webcal:") ?? "";
  const students = course ? `${course.students} student${course.students === 1 ? "" : "s"}` : "";
  return (
    <section id="reminders" className="scroll-mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 md:px-5">
      <p className="text-base font-semibold">
        {!isTeacher ? "Get deadlines and classes in your calendar" : !course ? "Reminders" : course.on ? "Students get deadline reminders by email" : "Deadline reminders by email are off"}
      </p>
      <Button variant="outline" onClick={() => setOpen(true)}>{isTeacher ? "Reminders" : "Set up"}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
          <DialogHeader className="border-b p-5 pr-12">
            <DialogTitle className="text-xl font-bold">Reminders</DialogTitle>
            <DialogDescription>{isTeacher ? "Emails to your students, and your own calendar." : "Your calendar and your emails, for all your courses."}</DialogDescription>
          </DialogHeader>
          {!data ? <p className="p-5 text-[15px]">{failed ? "This could not be loaded. Close it and try again." : "Loading…"}</p> : (
            <div className="min-h-0 divide-y overflow-y-auto overscroll-contain px-5 text-[15px]">
              {course ? (
                <div className="py-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex-1 basis-64">
                      <p className="font-semibold">{course.on ? "Emails to students are on" : "Email students before a deadline"}</p>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {course.ready || course.on
                          ? `A day before an assignment is due, students who haven’t finished it get one email. ${students} can get it. When you post a notice, you choose whether to email it.`
                          : "Email is not set up on this server yet."}
                      </p>
                    </div>
                    <Button variant={course.on ? "outline" : "default"} disabled={busy || (!course.on && !course.ready)} onClick={() => void post({ action: "course-emails", on: !course.on }, () => (course.on ? "Emails are off." : "Emails are on."))}>
                      {course.on ? "Turn off" : "Turn on"}
                    </Button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-5">
                    <button type="button" aria-expanded={example} className="min-h-8 text-sm font-semibold underline underline-offset-4" onClick={() => setExample((v) => !v)}>{example ? "Hide the example" : "See an example email"}</button>
                    {course.ready ? <button type="button" disabled={busy} className="min-h-8 text-sm font-semibold underline underline-offset-4 disabled:opacity-50" onClick={() => void post({ action: "test" }, (r) => `Sent to ${r.sentTo}`)}>Send it to me only</button> : null}
                  </div>
                  {example ? (
                    <div className="mt-2 rounded-lg border bg-card p-4">
                      <p className="mb-3 border-b pb-2 text-sm font-semibold">{course.example.subject}</p>
                      {course.example.body.split("\n\n").map((p) => <p key={p} className="mb-2.5">{p}</p>)}
                      <p className="font-semibold">{course.example.action.label}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="py-5">
                <p className="font-semibold">{isTeacher ? "Your calendar" : "Add it to your calendar"}</p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">Deadlines and online classes from all your open courses. New ones appear by themselves, though some calendar apps take up to a day.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a className={LINK} target="_blank" rel="noreferrer" href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`}>Google Calendar</a>
                  <a className={LINK} href={webcal}>iPhone, iPad or Mac</a>
                  <Button variant="outline" onClick={() => void navigator.clipboard.writeText(data.mine.calendar).then(() => showToast("Link copied", "success"), () => showToast("Could not copy. Try again.", "error"))}>Copy the link</Button>
                </div>
                <p className="mt-3 text-[13px] text-muted-foreground">
                  For Outlook and other apps, copy the link and choose “Subscribe from web” there. Anyone with your link can see these dates, so keep it to yourself.{" "}
                  <button type="button" disabled={busy} className="font-semibold underline underline-offset-4" onClick={() => { if (window.confirm("Make a new link? Calendars that use the old one stop updating.")) void post({ action: "new-link" }, () => "You have a new link. The old one no longer works."); }}>Make a new link</button>
                </p>
              </div>
              {isStudent ? (
                <div className="flex flex-wrap items-center justify-between gap-3 py-5">
                  <div className="flex-1 basis-64">
                    <p className="font-semibold">{data.mine.emails ? "Emails are on" : "Emails are off"}</p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">{data.mine.emails ? "If your lecturer uses reminders, you get an email a day before a deadline you haven’t finished, and when there is an important notice." : "You don’t get deadline reminders or notices by email, from any course."}</p>
                  </div>
                  <Button variant="outline" disabled={busy} onClick={() => void post({ action: "my-emails", on: !data.mine.emails }, () => (data.mine.emails ? "Emails are off." : "Emails are on."))}>{data.mine.emails ? "Turn off" : "Turn on"}</Button>
                </div>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
