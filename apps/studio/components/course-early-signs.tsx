"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@wiserfiles/ui/dialog";
import { showToast } from "@wiserfiles/ui/toast";
import type { SignsView } from "@/lib/sign-emails";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** For the lecturer: one quiet line on the course page. The names and reasons
 *  open on their own, so they are never on show in front of a class. */
export default function CourseEarlySigns({ courseId }: { courseId: number }) {
  const [data, setData] = useState<SignsView | null>(null);
  const [open, setOpen] = useState(false);
  const [example, setExample] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    // The page works without it, so a failure stays quiet.
    const res = await fetch(`/api/courses/early-signs?courseId=${courseId}`, { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? ((await res.json().catch(() => null)) as SignsView | null) : null;
    if (json) setData(json);
  }, [courseId]);

  useEffect(() => {
    // Fetch-on-open is intentional; results land in async callbacks.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, open]);

  async function turn(on: boolean) {
    setBusy(true);
    const res = await fetch("/api/courses/early-signs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ courseId, emails: on }),
    }).catch(() => null);
    if (res?.ok) showToast(on ? "Emails are on." : "Emails are off.", "success");
    else showToast((await res?.json().catch(() => null))?.error || "That didn't work. Try again.", "error");
    await load();
    setBusy(false);
  }

  // Stays while emails are on, so that they can be turned off.
  if (!data || (!data.signs.length && !data.emails.on)) return null;
  const { emails, signs, total } = data;
  return (
    <section id="early-signs" className="scroll-mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 md:px-5">
      <p className="text-base font-semibold">{signs.length ? `${signs.length} of ${total} students may need help` : "No student needs help right now"}</p>
      <Button variant="outline" onClick={() => setOpen(true)}>{signs.length ? "See who" : "Emails"}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="border-b p-5 pr-12">
            <DialogTitle className="text-xl font-bold">Students who may need help</DialogTitle>
            <DialogDescription>Based on marks entered so far and assignments already due. Students can’t see this list.</DialogDescription>
          </DialogHeader>
          <ul className="min-h-0 divide-y overflow-y-auto overscroll-contain px-5">
            {signs.map(({ student, reasons, emailedAt }) => (
              <li key={student.userId} className="grid gap-x-6 gap-y-1 py-3.5 sm:grid-cols-[13rem_1fr]">
                <div>
                  <p className="text-[15px] font-semibold">{student.name} {student.surname}</p>
                  <p className="text-[13px] tabular-nums text-muted-foreground">{student.studentId}{student.group ? `, ${student.group}` : ""}</p>
                </div>
                <div>
                  <ul className="flex flex-col gap-0.5 text-[15px]">{reasons.map((r) => <li key={r.key}>{r.text}</li>)}</ul>
                  {emailedAt ? <p className="mt-0.5 text-[13px] text-muted-foreground">Last emailed {day(emailedAt)}</p> : null}
                </div>
              </li>
            ))}
            {!signs.length ? <li className="py-5 text-[15px]">Nobody right now.</li> : null}
          </ul>
          <div className="border-t bg-muted/50 px-5 py-4 text-[15px]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 basis-72">
                <p className="font-semibold">{emails.on ? "Emails to students are on" : "Email students about their warnings"}</p>
                <p className="text-[13px] text-muted-foreground">
                  {emails.ready || emails.on
                    ? "Each warning is sent once, about an hour after it appears, so you have time to correct a mark. At most 10 emails go out a day, to the students with the most warnings first. Marks you hide from students are left out."
                    : "Email is not set up on this server yet."}
                </p>
              </div>
              {emails.on
                ? <Button variant="outline" disabled={busy} onClick={() => void turn(false)}>Turn off</Button>
                : <Button disabled={busy || !emails.ready} onClick={() => void turn(true)}>Turn on</Button>}
            </div>
            {emails.example ? (
              <>
                <button type="button" aria-expanded={example} className="mt-2 min-h-8 text-sm font-semibold underline underline-offset-4" onClick={() => setExample((v) => !v)}>{example ? "Hide the example" : "See an example email"}</button>
                {example ? (
                  <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border bg-card p-4">
                    <p className="mb-3 border-b pb-2 text-sm font-semibold">{emails.example.subject}</p>
                    <div className="flex flex-col gap-2.5">
                      <p>{emails.example.greeting}</p>
                      {emails.example.messages.map((m) => <p key={m}>{m}</p>)}
                      <p>{emails.example.closing}</p>
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
