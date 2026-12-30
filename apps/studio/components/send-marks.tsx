"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import styles from "./learn-studio.module.css";
import own from "./report.module.css";
import { KIND_NAMES, KINDS } from "@/lib/assessment-ca";
import type { SendPlan } from "@/lib/send-marks";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const names = (list: string[]) => (list.length > 6 ? `${list.slice(0, 6).join(", ")} and ${list.length - 6} more` : list.join(", "));

/** The button on an assignment's class page, and the dialog that shows what
 *  goes into the marks table before anything is saved. */
export default function SendMarks({ id }: { id: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<SendPlan | null>(null);
  const [zeros, setZeros] = useState(false);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const asked = useRef(0);

  const load = useCallback(async (item: number | null) => {
    const turn = ++asked.current;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/courses/assignments/${id}/send${item ? `?item=${item}` : ""}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (turn !== asked.current) return;
      if (!res.ok) throw new Error(json?.error);
      setPlan(json);
      setReplace(false);
    } catch (e) {
      if (turn === asked.current) setError((e instanceof Error && e.message) || "The marks could not be loaded.");
    } finally {
      if (turn === asked.current) setBusy(false);
    }
  }, [id]);

  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);

  const item = plan?.items.find((i) => i.id === plan.itemId);
  const rows = (plan?.rows ?? []).filter((r) => r.got != null || zeros);
  const same = rows.filter((r) => r.now && !r.now.absent && r.now.score === r.score);
  const fresh = rows.filter((r) => !r.now);
  const differ = rows.filter((r) => r.now && !same.includes(r));
  const nothing = (plan?.rows ?? []).filter((r) => r.got == null).length;
  const count = fresh.length + (replace ? differ.length : 0);
  const ready = Boolean(item && !item.locked && !plan?.wait);

  async function send() {
    if (!item) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/courses/assignments/${id}/send`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: item.id, zeros, replace: replace ? Object.fromEntries(differ.map((r) => [r.studentId, r.now?.score ?? null])) : {} }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      showToast(`${plural(json.sent, "mark")} sent to ${item.title}.`, "success");
      dialog.current?.close();
    } catch (e) {
      setError((e instanceof Error && e.message) || "Nothing was sent. Try again.");
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={styles.secondary} onClick={() => { setPlan(null); setZeros(false); setOpen(true); void load(null); }}>Send to marks table</button>
      {open ? (
        <dialog ref={dialog} className={`${styles.dialog} ${own.dialog}`} aria-labelledby="send-title" onClose={() => { asked.current++; setOpen(false); setBusy(false); }}>
          <h2 id="send-title">Send to the marks table</h2>
          {!plan ? <p>{error || "Working out the marks…"}</p> : !plan.items.length ? <p>This course has no marks table yet. Set up practical groups on the class page first.</p> : (
            <>
              <label style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", marginTop: 12 }}>
                Send the marks to
                <select value={plan.itemId ?? ""} disabled={busy} onChange={(e) => void load(Number(e.target.value))}>
                  {plan.itemId == null ? <option value="">Choose a column</option> : null}
                  {KINDS.filter((k) => plan.items.some((i) => i.kind === k)).map((k) => (
                    <optgroup key={k} label={KIND_NAMES[k].many}>
                      {plan.items.filter((i) => i.kind === k).map((i) => <option key={i.id} value={i.id} disabled={i.locked}>{i.title}{i.locked ? " (closed)" : ""}</option>)}
                    </optgroup>
                  ))}
                </select>
              </label>
              {item ? <p className={styles.soft} style={{ marginTop: 8 }}>{item.maxMarks === plan.outOf ? `Both are out of ${plan.outOf}.` : `This is out of ${plan.outOf} and ${item.title} is ${item.maxMarks === 100 ? "a percentage" : `out of ${item.maxMarks}`}, so each mark is converted.`}</p> : <p className={styles.soft} style={{ marginTop: 8 }}>To add a column, open the marks table and choose Assessment setup.</p>}
              {item?.locked ? <p className={own.bad} style={{ marginTop: 10 }}>{item.title} is closed for editing.</p> : null}
              {plan.wait ? <p className={own.bad} style={{ marginTop: 10 }}>{plan.wait}</p> : null}
              {ready ? (
                <>
                  <p style={{ marginTop: 14 }}>
                    <strong>{fresh.length ? `${plural(fresh.length, "new mark")} to send.` : "There are no new marks to send."}</strong>
                    {same.length ? ` ${plural(same.length, "mark is", "marks are")} already there.` : ""}
                  </p>
                  {plan.notReturned ? <p className={styles.soft}>{plural(plan.notReturned, "report")} left out until you give {plan.notReturned === 1 ? "it" : "them"} back, because students may see this table.</p> : null}
                  {plan.noGroup.length ? <p className={styles.soft}>Not in a practical group, so not in the table: {names(plan.noGroup)}.</p> : null}
                  {nothing ? <label className={own.tick}><input type="checkbox" checked={zeros} onChange={(e) => setZeros(e.target.checked)} /><span>Give 0 to the {plural(nothing, "student")} who handed nothing in</span></label> : null}
                  {differ.length ? <label className={own.tick}><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /><span>Replace the {plural(differ.length, "mark")} in the table that {differ.length === 1 ? "is" : "are"} different. Otherwise {differ.length === 1 ? "it stays" : "they stay"} as {differ.length === 1 ? "it is" : "they are"}.</span></label> : null}
                  {fresh.length || differ.length ? (
                    <div className={own.list} tabIndex={0} aria-label="Marks to send">
                      <table>
                        <thead><tr><th scope="col">Student</th><th scope="col" className={own.num}>Got</th><th scope="col" className={own.num}>In the table now</th><th scope="col" className={own.num}>{item?.title}</th></tr></thead>
                        <tbody>
                          {[...differ, ...fresh].map((r) => {
                            const kept = r.now && !replace;
                            return <tr key={r.studentId}><th scope="row">{r.name}</th><td className={own.num}>{r.got ?? "Nothing"}</td><td className={own.num}>{r.now ? (r.now.absent ? "Absent" : r.now.score) : ""}</td><td className={own.num}>{kept ? <span className={styles.soft}>stays</span> : <strong>{r.score}</strong>}</td></tr>;
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </>
              ) : null}
              {error ? <p role="alert" className={own.bad} style={{ marginTop: 12 }}>{error}</p> : null}
            </>
          )}
          <div className={styles.dialogActions}>
            {ready && (count || differ.length || nothing) ? <button type="button" className={styles.primary} disabled={busy || !count} onClick={() => void send()}>{busy ? "One moment…" : count ? `Send ${plural(count, "mark")}` : "Send"}</button> : null}
            <button type="button" className={styles.secondary} onClick={() => dialog.current?.close()}>Close</button>
          </div>
        </dialog>
      ) : null}
    </>
  );
}
