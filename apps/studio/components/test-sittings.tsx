"use client";

import { useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import base from "./learn-studio.module.css";
import styles from "./timed-test.module.css";
import { formatDue } from "@/lib/due";
import type { SittingRow } from "@/lib/timed-test-store";

export function sittingText(s: SittingRow | undefined): React.ReactNode {
  const extra = s?.extra ? <span className={base.rowNote} style={{ display: "block" }}>{s.extra} min extra</span> : null;
  if (!s || s.status === "none") return <><span className={base.soft}>Not started</span>{extra}</>;
  if (s.status === "writing") return <><strong className={styles.where}>{Math.ceil(s.remainingMs / 60_000)} min left</strong>{extra}</>;
  return <>{s.ranOut ? "Time ran out" : "Handed in"} <span className={styles.where}>{s.handedInAt ? formatDue(s.handedInAt) : ""}</span>{extra}</>;
}

/** Extra minutes, for one student or for everyone writing now. */
export function MoreTime({ id, userId, name, finished, closed, everyone, onDone }: { id: number; userId?: string; name?: string; finished?: boolean; closed?: boolean; everyone?: number; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState("10");
  const [busy, setBusy] = useState(false);

  async function give() {
    setBusy(true);
    try {
      const res = await fetch(`/api/courses/assignments/${id}/test`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "more-time", minutes: Number(minutes), ...(userId ? { userId } : { everyone: true }) }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) return showToast(json?.error || "Could not give more time.", "error");
      showToast(userId ? `${name} has ${minutes} more minutes` : `${json.count} student${json.count === 1 ? " has" : "s have"} ${minutes} more minutes`, "success");
      setOpen(false);
      await onDone();
    } catch {
      showToast("Could not give more time. Check your connection.", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return <button type="button" className={styles.more} style={{ display: "block" }} aria-label={userId ? `${finished ? "Let" : "Give"} ${name} ${finished ? "continue" : "more time"}` : undefined} onClick={() => setOpen(true)}>
      {everyone ? "Give everyone who is writing more time" : finished ? "Let them continue" : "More time"}
    </button>;
  }
  return (
    <form className={styles.time} style={userId ? { marginTop: 4 } : undefined} onSubmit={(e) => { e.preventDefault(); void give(); }}>
      <input type="number" min={1} max={240} required autoFocus aria-label="Minutes" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
      <span>minutes</span>
      <button type="submit" className={base.secondary} disabled={busy}>{busy ? "Giving…" : "Give"}</button>
      <button type="button" className={styles.more} onClick={() => setOpen(false)}>Cancel</button>
      {finished && closed ? <span className={base.rowNote} style={{ flexBasis: "100%" }}>The test has closed, so they may have seen the right answers already.</span> : null}
    </form>
  );
}
