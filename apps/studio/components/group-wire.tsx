"use client";

import { useCallback, useEffect, useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import { BirdsOnWire } from "@/components/drawings";
import type { GroupProgress } from "@/lib/group-progress";
import styles from "./course-page.module.css";

/** How the student's group is doing with the current assignment. It never says
 *  who has not finished. */
export default function GroupWire({ courseId }: { courseId: number }) {
  const [group, setGroup] = useState<GroupProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const res = await fetch(`/api/courses/group-progress?courseId=${courseId}`, { cache: "no-store" }).catch(() => null);
    if (res?.ok) setGroup((await res.json()).group);
  }, [courseId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => clearInterval(timer);
  }, [load]);
  if (!group) return null;

  const { size, done, mine, cheers, cheered, title, assignmentId } = group;
  const everyone = done === size;
  async function cheer() {
    setBusy(true);
    const res = await fetch("/api/courses/group-progress", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId }) }).catch(() => null);
    if (res?.ok) setGroup((await res.json()).group);
    else showToast("That didn't work. Try again.", "error");
    setBusy(false);
  }
  return (
    <div className={styles.wire}>
      <a href={`/course/${courseId}/assignment/${assignmentId}`}>{title}</a>
      <BirdsOnWire size={size} done={done} mine={mine} />
      <p>
        {everyone ? `All ${size} of you have finished. Your group earns the Full wire stamp.`
          : done === 0 ? "Nobody in your group has finished yet. Be the first on the wire."
          : `${done} of ${size} have finished.${mine ? "" : " There is a place for you."}`}
      </p>
      {done ? (
        <div className={styles.row}>
          <button type="button" disabled={busy || cheered} onClick={() => void cheer()}>{cheered ? "You said well done" : "Say well done"}</button>
          {cheers ? <span>{cheers} {cheers === 1 ? "person" : "people"} said well done to the group</span> : null}
        </div>
      ) : null}
    </div>
  );
}
