"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import ThemeToggle from "@wiserfiles/ui/theme-toggle";
import ReportPages, { type Place } from "./report-pages";
import { CommentList } from "./report-work";
import SendMarks from "./send-marks";
import styles from "./learn-studio.module.css";
import own from "./report.module.css";
import type { Assignment } from "@/lib/assignment-store";
import { formatDue } from "@/lib/due";
import { readMark } from "@/lib/mark-check";
import type { Report, ReportComment, ReportRow } from "@/lib/report-store";

type Data = { assignment: Assignment; state: "upcoming" | "open" | "late" | "closed"; isTeacher: boolean; rows: ReportRow[] };
type Shown = "all" | "todo" | "none";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const errorOf = (e: unknown, fallback: string) => (e instanceof Error && e.message && !/fetch/i.test(e.message) ? e.message : fallback);

async function send(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error || "That was not saved. Try again.");
  return json;
}

const waitsForMark = (r: ReportRow) => Boolean(r.report && r.report.score == null && !r.report.reopened);
const canReturn = (r: ReportRow) => Boolean(r.report && r.report.score != null && !r.report.returnedAt && !r.report.reopened);

function statusOf(r: ReportRow, closed: boolean): string {
  if (!r.report) return closed ? "Nothing handed in" : "Not yet";
  if (r.report.reopened) return "Asked for a new file";
  if (r.report.returnedAt) return "Given back";
  if (r.report.score != null) return "Marked, not given back";
  return r.comments ? "Being marked" : "To mark";
}

/** For whoever marks the class: who handed in, and one report at a time. */
export default function ReportClass({ courseId, id }: { courseId: number; id: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [show, setShow] = useState<Shown>("all");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/courses/reports?assignment=${id}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      setData(json);
      setError("");
    } catch (e) {
      setError(errorOf(e, "The class could not be loaded."));
    }
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  // The browser's own back button closes a report before it leaves the page.
  useEffect(() => {
    const back = () => { setOpen(new URLSearchParams(location.search).get("student")); void load(); };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(new URLSearchParams(location.search).get("student"));
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [load]);

  if (!data) {
    return (
      <main className={styles.root}><div className={styles.home}>
        {error ? <div className={styles.notice} role="alert"><p>{error}</p><button type="button" className={styles.secondary} onClick={() => void load()}>Try again</button></div> : <p>Loading the class…</p>}
      </div></main>
    );
  }

  const { assignment: a, rows, state } = data;
  const go = (user: string | null) => {
    const url = user ? `?student=${encodeURIComponent(user)}` : location.pathname;
    if (open && user) history.replaceState(null, "", url); else history.pushState(null, "", url);
    setOpen(user);
    if (!user) void load();
  };
  const here = rows.filter((r) => r.report);
  const current = here.find((r) => r.userId === open);
  if (current?.report) {
    return <Marking key={current.report.id} assignment={a} row={current} rows={here} go={go} onChange={(change) => setData((d) => d && { ...d, rows: d.rows.map((r) => (r.userId === current.userId ? { ...r, ...change } : r)) })} />;
  }

  const closed = state === "closed";
  const todo = rows.filter(waitsForMark);
  const ready = rows.filter(canReturn);
  const shown = show === "todo" ? todo : show === "none" ? rows.filter((r) => !r.report) : rows;
  const scores = here.flatMap((r) => (r.report?.score != null ? [r.report.score] : []));
  const when = state === "upcoming" && a.opensAt ? `Opens ${formatDue(a.opensAt)}` : !a.dueAt ? "No deadline" : `${state === "open" ? "Due" : "Was due"} ${formatDue(a.dueAt)}${state === "late" ? ", late work accepted" : ""}`;

  async function giveBack() {
    setBusy(true);
    try {
      const { returned } = await send("/api/courses/reports", { assignment: id, returnIds: ready.map((r) => r.report!.id) });
      showToast(`${plural(returned, "report")} given back.`, "success");
    } catch (e) {
      showToast(errorOf(e, "They were not given back. Try again."), "error");
    }
    await load();
    setBusy(false);
  }

  return (
    <main className={styles.root}>
      <header className={styles.bar}>
        <a className={styles.back} style={{ textDecoration: "none" }} href={`/course/${courseId}`}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 3L5 9l6 6" /></svg>
          Class
        </a>
        <span className={styles.barEnd}>{data.isTeacher ? <SendMarks id={id} /> : null}<ThemeToggle /></span>
      </header>
      <div className={styles.home}>
        <div style={{ flex: "1 1 100%" }}>
          {error ? <p role="alert" style={{ marginBottom: 12 }}>Not updating right now. Showing the last list received.</p> : null}
          <h1 style={{ fontSize: 34, lineHeight: 1.15 }}>{a.title}</h1>
          <p className={styles.soft} style={{ marginTop: 4 }}>
            {when}. {here.length} of {plural(rows.length, "student")} handed in.{scores.length ? ` ${scores.length} marked, with an average of ${Math.round((scores.reduce((x, y) => x + y, 0) / scores.length) * 10) / 10} out of ${a.maxMarks}.` : ""}
          </p>
          <div className={own.row} style={{ marginTop: 16 }}>
            {todo.length ? <button type="button" className={styles.primary} onClick={() => go(todo[0].userId)}>{scores.length ? "Continue marking" : "Start marking"}</button> : null}
            {ready.length ? <button type="button" className={todo.length ? styles.secondary : styles.primary} disabled={busy} onClick={() => void giveBack()}>Give back {plural(ready.length, "marked report")}</button> : null}
          </div>
          {ready.length ? <p className={styles.soft} style={{ marginTop: 8 }}>Students see their mark and your comments once you give reports back.</p> : null}
        </div>
        <section className={styles.panel} style={{ flex: "1 1 100%", minWidth: 0 }}>
          {rows.length ? (
            <>
              <div className={styles.switch} role="group" aria-label="Students to show" style={{ flexWrap: "wrap" }}>
                {([["all", "Everyone", rows.length], ["todo", "To mark", todo.length], ["none", "Nothing handed in", rows.length - here.length]] as [Shown, string, number][]).map(([k, label, n]) => <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>{label} {n}</button>)}
              </div>
              <div className={styles.scroll}>
                <table className={`${styles.table} ${styles.names}`}>
                  <thead><tr><th scope="col">Student</th><th scope="col">Handed in</th><th scope="col">Status</th><th scope="col" className={styles.num}>Mark of {a.maxMarks}</th></tr></thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.userId}>
                        <th scope="row">
                          {r.report ? <button type="button" className={own.link} style={{ textAlign: "left" }} onClick={() => go(r.userId)}>{r.name}</button> : r.name}
                          <span className={styles.rowNote} style={{ display: "block", fontWeight: 400 }}>{[r.studentId, r.group].filter((x) => x && x !== r.name).join(", ")}</span>
                        </th>
                        <td>{r.report ? <>{formatDue(r.report.handedInAt)}{r.report.late ? <strong>, late</strong> : null}</> : ""}</td>
                        <td>{statusOf(r, closed)}{r.comments ? <span className={styles.rowNote} style={{ display: "block" }}>{plural(r.comments, "comment")}</span> : null}</td>
                        <td className={styles.num}>{r.report?.score ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!shown.length ? <p className={styles.soft} style={{ marginTop: 14 }}>{show === "todo" ? "Nothing is waiting to be marked." : "Everybody has handed in."}</p> : null}
            </>
          ) : <p>{data.isTeacher ? "No students have joined this class yet. Share the join link from the class page." : "There are no students in the groups you are assigned to."}</p>}
        </section>
      </div>
    </main>
  );
}

function Marking({ assignment, row, rows, go, onChange }: { assignment: Assignment; row: ReportRow; rows: ReportRow[]; go: (user: string | null) => void; onChange: (change: Partial<ReportRow>) => void }) {
  const report = row.report as Report;
  const max = assignment.maxMarks ?? 100;
  const url = `/api/courses/reports/${report.id}`;
  // What was on the screen when it was opened. The server refuses changes to another version.
  const [version] = useState(report.version);
  const [comments, setComments] = useState<ReportComment[] | null>(null);
  const [on, setOn] = useState<number | null>(null);
  const [draft, setDraft] = useState<(Place & { body: string }) | null>(null);
  const [editing, setEditing] = useState<{ id: number; body: string } | null>(null);
  const [score, setScore] = useState(report.score == null ? "" : String(report.score));
  const [feedback, setFeedback] = useState(report.feedback);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const at = rows.findIndex((r) => r.userId === row.userId);
  const next = [...rows.slice(at + 1), ...rows.slice(0, at)].find(waitsForMark);
  const unsaved = score.trim() !== (report.score == null ? "" : String(report.score)) || feedback !== report.feedback || Boolean(draft?.body.trim()) || editing !== null;

  useEffect(() => {
    let gone = false;
    fetch(url, { cache: "no-store" }).then(async (r) => { const json = await r.json(); if (!r.ok) throw new Error(json?.error); if (!gone) setComments(json.comments); })
      .catch(() => { if (!gone) setError("The comments could not be loaded. Close this report and open it again."); });
    return () => { gone = true; };
  }, [url]);
  useEffect(() => { if (draft) box.current?.focus(); }, [draft?.page, draft?.x, draft?.y]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [unsaved]);

  async function act(body: Record<string, unknown>): Promise<{ comments?: ReportComment[] } | null> {
    setBusy(true);
    setError("");
    try {
      const json = await send(url, { version, ...body });
      if (json.comments) { setComments(json.comments); onChange({ comments: json.comments.length }); }
      return json;
    } catch (e) {
      setError(errorOf(e, "That was not saved. Check your connection and try again."));
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function saveDraft(): Promise<boolean> {
    if (!draft?.body.trim()) return true;
    const before = new Set(comments?.map((c) => c.id));
    const saved = await act({ action: "comment", ...draft });
    if (!saved) return false;
    setDraft(null);
    setOn(saved.comments?.find((c) => !before.has(c.id))?.id ?? null);
    return true;
  }
  async function saveEdit(): Promise<boolean> {
    if (!editing) return true;
    if (!(await act({ action: "edit-comment", commentId: editing.id, body: editing.body }))) return false;
    setEditing(null);
    return true;
  }
  async function save(then: string | null) {
    const read = readMark(score, max);
    if ("problem" in read) return setError(read.problem);
    if (read.entry.absent) return setError("Type a number.");
    // A comment still being written is kept, not lost.
    if (!(await saveDraft()) || !(await saveEdit())) return;
    if (!(await act({ action: "mark", score: read.entry.score, feedback }))) return;
    onChange({ report: { ...report, score: read.entry.score, feedback: feedback.trim() } });
    setFeedback(feedback.trim());
    showToast(`${row.name}: ${read.entry.score == null ? "saved without a mark" : `${read.entry.score} out of ${max} saved`}.`, "success");
    if (then) go(then);
  }
  async function reopen(reopened: boolean) {
    if (reopened && !window.confirm(`Let ${row.name} hand in another file? The mark and comments here are cleared when the new one arrives.`)) return;
    if (await act({ action: "reopen", reopened })) onChange({ report: { ...report, reopened } });
  }
  const leave = (to: string | null) => { if (!unsaved || window.confirm("Leave without saving what you wrote here?")) go(to); };
  const place = (p: Place) => setDraft((d) => ({ ...p, body: d?.body ?? "" }));

  return (
    <main className={`${styles.root} ${styles.lesson}`}>
      <header className={styles.bar}>
        <button type="button" className={styles.back} onClick={() => leave(null)}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 3L5 9l6 6" /></svg>
          All reports
        </button>
        <strong>{row.name}</strong>
        <span className={styles.soft}>{[row.studentId !== row.name && row.studentId, `handed in ${formatDue(report.handedInAt)}`, report.late && "late"].filter(Boolean).join(", ")}</span>
        <span className={styles.barEnd}>
          <span className={own.walk}>
            <button type="button" aria-label="Previous report" disabled={at <= 0} onClick={() => leave(rows[at - 1].userId)}>‹</button>
            <span className={styles.soft}>{at + 1} of {rows.length}</span>
            <button type="button" aria-label="Next report" disabled={at >= rows.length - 1} onClick={() => leave(rows[at + 1].userId)}>›</button>
          </span>
          <ThemeToggle />
        </span>
      </header>
      <div className={own.screen}>
        <ReportPages url={`${url}/file?v=${version}`} comments={comments ?? []} chosen={on} draft={draft} onChoose={setOn} onPlace={report.reopened ? undefined : place} />
        <aside className={own.panel} aria-label="Marking">
          {error ? <p role="alert" className={own.bad} style={{ marginBottom: 14 }}>{error}</p> : null}
          {report.reopened ? (
            <section>
              <h2>Waiting for a new file</h2>
              <p style={{ marginTop: 6 }}>{row.name} can hand this in again, also after the deadline.</p>
              <button type="button" className={`${styles.secondary} ${own.small}`} style={{ marginTop: 12 }} disabled={busy} onClick={() => void reopen(false)}>Take that back</button>
            </section>
          ) : (
            <section>
              <h2>{report.returnedAt ? "Mark, already given back" : "Mark"}</h2>
              <div className={own.score} style={{ marginTop: 8 }}>
                <input aria-label={`Mark out of ${max}`} inputMode="decimal" autoComplete="off" value={score} onChange={(e) => { setScore(e.target.value); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter") void save(next?.userId ?? null); }} />
                <span className={styles.soft}>out of {max}</span>
              </div>
              <label htmlFor="feedback">Overall comment</label>
              <textarea id="feedback" value={feedback} placeholder="What went well, and what to work on" onChange={(e) => setFeedback(e.target.value)} />
              <div className={own.row}>
                <button type="button" className={`${styles.primary} ${own.small}`} disabled={busy} onClick={() => void save(next?.userId ?? null)}>{next ? "Save and next" : "Save"}</button>
                {next ? <button type="button" className={`${styles.secondary} ${own.small}`} disabled={busy} onClick={() => void save(null)}>Save</button> : null}
              </div>
              {report.returnedAt ? <p className={styles.soft} style={{ marginTop: 10 }}>{row.name} sees changes as soon as you save them.</p> : null}
            </section>
          )}
          <section>
            <h2>Comments</h2>
            {draft ? (
              <div style={{ marginTop: 8 }}>
                <label htmlFor="comment" style={{ marginTop: 0 }}>New comment on page {draft.page}</label>
                <textarea id="comment" ref={box} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void saveDraft(); }} />
                <div className={own.row}>
                  <button type="button" className={`${styles.primary} ${own.small}`} disabled={busy || !draft.body.trim()} onClick={() => void saveDraft()}>Add comment</button>
                  <button type="button" className={own.link} onClick={() => setDraft(null)}>Cancel</button>
                </div>
              </div>
            ) : !report.reopened ? (
              <>
                <p className={styles.soft}>Click a place in the report, or drag over part of it.</p>
                <button type="button" className={own.link} onClick={() => place({ page: comments?.at(-1)?.page ?? 1, x: 0.04, y: 0.04, w: 0, h: 0 })}>Add one without the mouse</button>
              </>
            ) : null}
            {comments === null ? null : (
              <CommentList comments={comments} on={on} onChoose={setOn} tools={(c) => (report.reopened ? null : editing?.id === c.id ? (
                <div style={{ marginTop: 8 }}>
                  <textarea aria-label="Change the comment" value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                  <div className={own.row}><button type="button" className={`${styles.primary} ${own.small}`} disabled={busy || !editing.body.trim()} onClick={() => void saveEdit()}>Save</button><button type="button" className={own.link} onClick={() => setEditing(null)}>Cancel</button></div>
                </div>
              ) : on === c.id ? (
                <div className={own.row} style={{ margin: "4px 0 0 38px" }}><button type="button" className={own.link} onClick={() => setEditing({ id: c.id, body: c.body })}>Change</button><button type="button" className={own.link} disabled={busy} onClick={() => void act({ action: "edit-comment", commentId: c.id, body: "" })}>Delete</button></div>
              ) : null)} />
            )}
          </section>
          <section>
            <h2>The file</h2>
            <p className={own.row} style={{ gap: "4px 18px" }}>
              <a className={own.link} href={`${url}/file`} download={report.fileName}>Download the PDF</a>
              {report.hasSource ? <a className={own.link} href={`${url}/file?source=1`} download>Download the LaTeX project</a> : null}
              {!report.reopened ? <button type="button" className={own.link} disabled={busy} onClick={() => void reopen(true)}>Ask for a new file</button> : null}
            </p>
          </section>
        </aside>
      </div>
    </main>
  );
}
