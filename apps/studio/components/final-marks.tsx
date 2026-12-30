"use client";

import { useMemo, useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import { NumberBox } from "@/components/assessment-setup";
import type { MarkSheetData } from "@/components/mark-entry";
import shared from "@/components/mark-entry.module.css";
import styles from "@/components/final-marks.module.css";
import { formatCa } from "@/lib/assessment-ca";
import { DEFAULT_FINAL, describeFinal, finalProblem, OUTCOMES, workOutFinal, type FinalRule, type Outcome } from "@/lib/final-mark";
import { filterStudents } from "@/lib/mark-check";

/** This close under the pass mark is worth a second look before the list goes up. */
const NEARLY = 2;
type Show = "all" | "pass" | "fail" | "near" | "waiting";
const FAILED: Outcome[] = ["fail", "low-exam", "low-ca", "absent"];
const people = (n: number) => `${n} student${n === 1 ? "" : "s"}`;

/** CA and the exam put together, and who passes. For the course's teacher. */
export default function FinalMarks({ data, courseId, post, onData, setUp }: {
  data: MarkSheetData;
  /** For the whole class, which is what can be downloaded. */
  courseId?: number;
  post: (body: Record<string, unknown>) => Promise<string | null>;
  onData: (update: (now: MarkSheetData) => MarkSheetData) => void;
  setUp?: () => void;
}) {
  const saved = data.final ?? null;
  const [draft, setDraft] = useState<FinalRule | null>(null);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [search, setSearch] = useState("");
  const [names, setNames] = useState(false);

  const editing = changing || !saved;
  const rule = editing ? draft ?? saved ?? DEFAULT_FINAL : saved;
  const wrong = finalProblem(rule);
  const set = (change: Partial<FinalRule>) => { setProblem(""); setDraft({ ...rule, ...change }); };

  const rows = useMemo(() => {
    if (wrong) return [];
    const marks = new Map(data.marks.map((m) => [`${m.itemId}:${m.studentId}`, m]));
    return data.students.map((student) => {
      const mark = workOutFinal(data.items, (i) => marks.get(`${i.id}:${student.studentId}`), data.rule, rule);
      return { student, ...mark, near: mark.outcome === "fail" && mark.final != null && rule.pass - mark.final <= NEARLY };
    });
  }, [data, rule, wrong]);
  const pick: Record<Show, typeof rows> = {
    all: rows,
    pass: rows.filter((r) => r.outcome === "pass"),
    fail: rows.filter((r) => FAILED.includes(r.outcome)),
    near: rows.filter((r) => r.near),
    waiting: rows.filter((r) => r.outcome === "waiting"),
  };
  const found = new Set(filterStudents(data.students, search));
  const shown = pick[show].filter((r) => found.has(r.student));
  const done = rows.filter((r) => r.final != null);

  if (!data.items.some((i) => i.kind === "exam")) {
    return <p className={shared.pad}>This course has no exam to combine with CA. {setUp ? <button type="button" className={shared.link} onClick={setUp}>Add one in Assessment setup</button> : null}</p>;
  }

  async function save() {
    setBusy(true);
    const error = await post({ final: rule });
    setBusy(false);
    if (error) return setProblem(error);
    onData((now) => ({ ...now, final: rule }));
    setDraft(null);
    setChanging(false);
    showToast("Final marks are worked out this way from now on.", "success");
  }

  return (
    <div className={`${shared.body} ${shared.pad}`}>
      {editing ? (
        <section className={styles.rule} aria-labelledby="final-how">
          <h3 id="final-how">How the final mark is worked out</h3>
          <div className={styles.parts}>
            <span>The exam counts <NumberBox label="The exam’s share of the final mark" value={rule.exam} suffix="%" onChange={(exam) => set({ exam })} /></span>
            <span>CA counts <NumberBox label="CA’s share of the final mark" value={Number.isFinite(rule.exam) ? Number(formatCa(100 - rule.exam)) : NaN} suffix="%" onChange={(ca) => set({ exam: Number(formatCa(100 - ca)) })} /></span>
            <span>To pass, a student needs <NumberBox label="The pass mark" value={rule.pass} suffix="%" onChange={(pass) => set({ pass })} /></span>
          </div>
          <div className={styles.options}>
            <span>
              <label><input type="checkbox" checked={rule.examNeeded != null} onChange={(e) => set({ examNeeded: e.target.checked ? 40 : null })} />They also need a certain mark in the exam itself</label>
              {rule.examNeeded != null ? <NumberBox label="The least needed in the exam" value={rule.examNeeded} suffix="%" onChange={(examNeeded) => set({ examNeeded })} /> : null}
            </span>
            <label><input type="checkbox" checked={rule.round} onChange={(e) => set({ round: e.target.checked })} />Round to a whole number first, so {formatCa((Number.isFinite(rule.pass) ? rule.pass : 50) - 0.5)} becomes a pass</label>
          </div>
          <div className={styles.save}>
            <button type="button" className={shared.main} disabled={busy || Boolean(wrong)} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
            {saved ? <button type="button" className={shared.plain} disabled={busy} onClick={() => { setDraft(null); setChanging(false); setProblem(""); }}>Cancel</button> : null}
            <span role="status" className={problem || wrong ? shared.bad : shared.muted}>{problem || wrong || "The list below shows what this gives. It changes no marks."}</span>
          </div>
        </section>
      ) : (
        <p className={styles.words}>{describeFinal(rule, data.rule.needed)} <button type="button" className={shared.link} onClick={() => setChanging(true)}>Change</button></p>
      )}

      {!wrong ? (
        <>
          <p className={styles.result} role="status">
            {done.length ? <><strong>{pick.pass.length} of {people(rows.length)} {pick.pass.length === 1 ? "passes" : "pass"}.</strong> The average final mark is {formatCa(done.reduce((a, r) => a + (r.final as number), 0) / done.length)}%.</> : <strong>No exam marks have been entered yet.</strong>}
            {pick.waiting.length && done.length ? ` ${people(pick.waiting.length)} ${pick.waiting.length === 1 ? "has" : "have"} no exam mark yet.` : ""}
          </p>
          <div className={styles.tools}>
            <input className={shared.box} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a name or part of a number" aria-label="Find a student" />
            <select className={shared.box} aria-label="Students to show" value={show} onChange={(e) => setShow(e.target.value as Show)}>
              <option value="all">Everyone ({rows.length})</option>
              <option value="pass">Passed ({pick.pass.length})</option>
              <option value="fail">Not passed ({pick.fail.length})</option>
              <option value="near">Within {NEARLY} marks of a pass ({pick.near.length})</option>
              <option value="waiting">No exam mark yet ({pick.waiting.length})</option>
            </select>
            {courseId && saved && !editing ? (
              <span className={styles.downloads}>
                <a className={shared.link} href={`/api/groups/final?courseId=${courseId}`} download>Download as Excel</a>
                <a className={shared.link} href={`/api/groups/final?courseId=${courseId}&format=pdf${names ? "&names=1" : ""}`} download>Download the pass list</a>
                <label><input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} />with names</label>
              </span>
            ) : null}
          </div>
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead><tr><th scope="col">Student</th><th scope="col">CA</th><th scope="col">Exam</th><th scope="col">Final</th><th scope="col">Result</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.student.userId}>
                    <th scope="row">{r.student.name} {r.student.surname}<span className={shared.id}>{r.student.studentId}{r.student.group ? `, ${r.student.group}` : ""}</span></th>
                    <td>{r.ca ?? ""}</td>
                    <td>{r.outcome === "absent" ? "Absent" : r.exam ?? ""}</td>
                    <td><strong>{r.final ?? ""}</strong></td>
                    <td className={r.outcome === "pass" ? shared.ok : r.outcome === "waiting" ? shared.muted : shared.bad}>{OUTCOMES[r.outcome]}{r.near ? <span className={shared.muted}>, {formatCa(rule.pass - (r.final as number))} short</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!shown.length ? <p className={shared.muted} style={{ marginTop: 12 }}>Nobody to show here.</p> : null}
        </>
      ) : null}
    </div>
  );
}
