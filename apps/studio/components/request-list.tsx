"use client";

import { useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Label } from "@wiserfiles/ui/label";
import { showToast } from "@wiserfiles/ui/toast";

export type ListedRequest = { userId: string; name: string; note: string; check: string };

/** Brings the reject box into view once, when it opens. */
const revealForm = (form: HTMLFormElement | null) => form?.scrollIntoView({ block: "nearest" });

/** Students waiting for a yes or no: accept everyone together, untick a few, or
 *  reject one with a reason. Used for joining a course and for its groups. */
export default function RequestList({
  title,
  requests,
  reasons,
  reasonId,
  busy,
  onAccept,
  onReject,
}: {
  title: (count: number) => string;
  requests: ListedRequest[];
  reasons: readonly string[];
  reasonId: string;
  busy: boolean;
  onAccept: (userIds: string[]) => Promise<boolean>;
  onReject: (userId: string, reason: string) => Promise<boolean>;
}) {
  // Everyone is ticked, except requests that need a look. A tap flips one.
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState("");
  const [reason, setReason] = useState("");
  if (!requests.length) return null;

  const ticked = requests.filter((x) => (x.check === "") !== flipped.has(x.userId)).map((x) => x.userId);
  const allTicked = ticked.length === requests.length;

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-primary p-3">
      <h3 className="text-sm font-semibold">{title(requests.length)}</h3>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {requests.length > 1 ? (
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={allTicked}
              onChange={() => setFlipped(new Set(requests.filter((x) => (x.check === "") === allTicked).map((x) => x.userId)))}
            />
            Select all
          </label>
        ) : <span />}
        <Button disabled={busy || !ticked.length} onClick={() => void onAccept(ticked).then((ok) => { if (ok) setFlipped(new Set()); })}>
          {allTicked && ticked.length > 1 ? `Accept all ${ticked.length}` : `Accept ${ticked.length || ""}`}
        </Button>
      </div>
      <ul className="flex max-h-[34rem] flex-col divide-y divide-input overflow-y-auto">
        {requests.map((x) => (
          <li key={x.userId} className="py-2">
            <div className="flex items-center justify-between gap-3">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="size-4 shrink-0"
                  checked={ticked.includes(x.userId)}
                  onChange={() => setFlipped((now) => {
                    const next = new Set(now);
                    if (!next.delete(x.userId)) next.add(x.userId);
                    return next;
                  })}
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm">{x.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{x.note}</span>
                  {x.check ? <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">{x.check}</span> : null}
                </span>
              </label>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                aria-expanded={rejecting === x.userId}
                onClick={() => { setRejecting(rejecting === x.userId ? "" : x.userId); setReason(""); }}
              >
                Reject
              </Button>
            </div>
            {rejecting === x.userId ? (
              <form
                ref={revealForm}
                className="mt-2 flex flex-col gap-2 rounded-lg bg-muted p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void onReject(x.userId, reason).then((ok) => {
                    if (!ok) return;
                    setRejecting("");
                    showToast(`${x.name} was told why`, "success");
                  });
                }}
              >
                <Label htmlFor={reasonId}>Reason, which {x.name.split(" ")[0] || "the student"} will see</Label>
                <div className="flex flex-wrap gap-1.5">
                  {reasons.map((text) => (
                    <button
                      key={text}
                      type="button"
                      aria-pressed={reason === text}
                      onClick={() => setReason(text)}
                      className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-left text-xs aria-pressed:border-primary aria-pressed:font-medium"
                    >
                      {text}
                    </button>
                  ))}
                </div>
                <textarea
                  id={reasonId}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  maxLength={300}
                  placeholder="Or type your own"
                  className="w-full rounded-md border border-input bg-background p-2 text-sm"
                />
                <div className="flex gap-2">
                  <Button type="submit" size="sm" variant="destructive" disabled={busy || !reason.trim()}>Reject</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setRejecting("")}>Cancel</Button>
                </div>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
