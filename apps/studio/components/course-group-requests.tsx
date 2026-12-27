"use client";

import { useCallback, useEffect, useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import RequestList from "@/components/request-list";
import { GROUP_DECLINE_REASONS } from "@/lib/class-list";
import type { AcceptResult, GroupPolicy, GroupRequestRow } from "@/lib/groups-store";

const CHOICES: [GroupPolicy, string][] = [
  ["approve", "I approve each student's choice of group"],
  ["open", "Students join any open group without asking"],
];

/** For lecturers: who may enter a practical group, and the students waiting. */
export default function CourseGroupRequests({ courseId }: { courseId: number }) {
  const [policy, setPolicy] = useState<GroupPolicy | null>(null);
  const [requests, setRequests] = useState<GroupRequestRow[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/groups?courseId=${courseId}`, { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    if (!json?.policy) return;
    setPolicy(json.policy);
    setRequests(json.requests ?? []);
  }, [courseId]);

  useEffect(() => {
    // Requests arrive while the lecturer is looking, for example during class.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  async function post(body: Record<string, unknown>): Promise<Partial<AcceptResult> | null> {
    setBusy(true);
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, ...body }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(json?.error || "That didn't work. Try again.", "error");
        return null;
      }
      return json;
    } catch {
      showToast("That didn't work. Check your connection and try again.", "error");
      return null;
    } finally {
      await load();
      setBusy(false);
    }
  }

  function report(done: Partial<AcceptResult>) {
    if (done.accepted) showToast(`${done.accepted} student${done.accepted === 1 ? "" : "s"} accepted`, "success");
    const left = done.failed ?? [];
    if (left.length) showToast(left.length === 1 ? `${left[0].name} is still waiting. ${left[0].error}` : `${left.length} are still waiting, because their group is full or closed.`, "error");
  }

  if (!policy) return null;
  return (
    <div className="mt-4 flex flex-col gap-4">
      <fieldset disabled={busy}>
        <legend className="mb-1 text-sm font-medium">Joining a group</legend>
        {CHOICES.map(([value, label]) => (
          <label key={value} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input
              type="radio"
              name={`group-policy-${courseId}`}
              checked={policy === value}
              onChange={() => {
                setPolicy(value);
                void post({ action: "set-policy", policy: value }).then((done) => { if (done) report(done); });
              }}
            />
            {label}
          </label>
        ))}
        {policy === "approve" && requests.length ? (
          <p className="text-xs text-muted-foreground">If you let students join without asking, those waiting go in now, as far as there is space.</p>
        ) : null}
      </fieldset>
      <RequestList
        title={(n) => `${n} ${n === 1 ? "student is" : "students are"} asking for a group`}
        requests={requests.map((x) => ({
          userId: x.userId,
          name: x.name,
          note: `${x.studentId}, ${x.fromName ? `move from ${x.fromName} to ${x.groupName}` : x.groupName}`,
          check: x.check,
        }))}
        reasons={GROUP_DECLINE_REASONS}
        reasonId="group-reject-reason"
        busy={busy}
        onAccept={async (userIds) => {
          const done = await post({ action: "accept-requests", userIds });
          if (done) report(done);
          return Boolean(done);
        }}
        onReject={async (memberUserId, reason) => Boolean(await post({ action: "decline-request", memberUserId, reason }))}
      />
    </div>
  );
}
