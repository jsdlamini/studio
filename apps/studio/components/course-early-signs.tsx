"use client";

import { useEffect, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@wiserfiles/ui/dialog";
import type { EarlySign } from "@/lib/early-signs";

type Signs = { total: number; signs: EarlySign[] };

/** For the lecturer: one quiet line on the course page. The names and reasons
 *  open on their own, so they are never on show in front of a class. */
export default function CourseEarlySigns({ courseId }: { courseId: number }) {
  const [data, setData] = useState<Signs | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let gone = false;
    void fetch(`/api/courses/early-signs?courseId=${courseId}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: Signs | null) => { if (!gone && json) setData(json); })
      .catch(() => { /* the page works without it */ });
    return () => { gone = true; };
  }, [courseId, open]);

  if (!data?.signs.length) return null;
  const n = data.signs.length;
  return (
    <section id="early-signs" className="scroll-mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 md:px-5">
      <p className="text-base font-semibold">
        {n} of {data.total} students may need help
      </p>
      <Button variant="outline" onClick={() => setOpen(true)}>See who</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="border-b p-5 pr-12">
            <DialogTitle className="text-xl font-bold">Students who may need help</DialogTitle>
            <DialogDescription>Based on marks entered so far and assignments already due. Students can’t see this.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y overflow-y-auto overscroll-contain px-5">
            {data.signs.map(({ student, reasons }) => (
              <li key={student.userId} className="grid gap-x-6 gap-y-1 py-3.5 sm:grid-cols-[13rem_1fr]">
                <div>
                  <p className="text-[15px] font-semibold">{student.name} {student.surname}</p>
                  <p className="text-[13px] tabular-nums text-muted-foreground">{student.studentId}{student.group ? `, ${student.group}` : ""}</p>
                </div>
                <ul className="flex flex-col gap-0.5 text-[15px]">
                  {reasons.map((r) => <li key={r}>{r}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </section>
  );
}
