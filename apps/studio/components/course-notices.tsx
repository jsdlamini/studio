"use client";

import { useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { NOTICE_WAIT_MINUTES } from "@/lib/reminder-times";
import type { Teaching } from "@/components/use-teaching";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

/** Short messages from the lecturer to the whole class. */
export default function CourseNotices({ teaching, isTeacher }: { teaching: Teaching; isTeacher: boolean }) {
  const { data, busy, post } = teaching;
  const [text, setText] = useState("");
  // Follows the course's reminders until the lecturer picks for this notice.
  const [picked, setPicked] = useState<boolean | null>(null);
  const [all, setAll] = useState(false);
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const canEmail = data.noticeEmails?.ready === true;
  const email = canEmail && (picked ?? data.noticeEmails!.on);
  const shown = all ? data.notices : data.notices.slice(0, 3);
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Notices</h2>
      {isTeacher ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => { e.preventDefault(); void post({ action: "add-notice", body: text, email }, email ? `Posted. The email goes out in about ${NOTICE_WAIT_MINUTES} minutes.` : "Posted to the class").then((ok) => { if (ok) { setText(""); setPicked(null); } }); }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={text ? 3 : 1}
            maxLength={5000}
            aria-label="Write a notice to the class"
            placeholder="Write a notice to the class"
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          {text.trim() ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <Button type="submit" disabled={busy}>Post</Button>
              {canEmail ? <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={email} onChange={(e) => setPicked(e.target.checked)} />Email it to the class too</label> : null}
            </div>
          ) : null}
        </form>
      ) : null}
      {shown.length ? (
        <ul className="flex flex-col divide-y divide-input">
          {shown.map((n) => (
            <li key={n.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-sm whitespace-pre-wrap break-words">{n.body}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{day(n.createdAt)}{!n.email ? "" : n.email.waiting ? ". The email goes out in a few minutes. Delete the notice to stop it." : n.email.sent ? `. Emailed to ${n.email.sent} student${n.email.sent === 1 ? "" : "s"}` : ""}</p>
              </div>
              {isTeacher ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm("Delete this notice?")) void post({ action: "delete-notice", id: n.id }); }}>Delete</Button> : null}
            </li>
          ))}
        </ul>
      ) : isTeacher ? null : <p className="text-sm text-muted-foreground">No notices yet.</p>}
      {data.notices.length > 3 ? <Button size="sm" variant="ghost" className="self-start" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${data.notices.length}`}</Button> : null}
    </div>
  );
}
