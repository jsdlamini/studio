"use client";

import { useCallback, useEffect, useState } from "react";
import ThemeToggle from "@wiserfiles/ui/theme-toggle";
import SendMarks from "./send-marks";
import styles from "./learn-studio.module.css";
import { MoreTime, sittingText } from "./test-sittings";
import type { SittingRow } from "@/lib/timed-test-store";
import type { classInsight } from "@/lib/assignments";
import type { Assignment } from "@/lib/assignment-store";
import { formatDue } from "@/lib/due";

type Data = ReturnType<typeof classInsight> & {
  assignment: Assignment;
  state: "upcoming" | "open" | "late" | "closed";
  exercises: { id: number; title: string; points: number; pick?: "one" | "many" }[];
  /** Only for a timed test. */
  sittings?: Record<string, SittingRow>;
  waiting?: number;
};

const CELL = { solved: "Solved", stuck: "Stuck", trying: "Trying", none: "" } as const;

export default function AssignmentClass({ courseId, id }: { courseId: number; id: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/courses/assignments/${id}?view=class`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      setData(json);
      setError("");
    } catch (e) {
      setError((e instanceof Error && e.message) || "The class could not be loaded.");
    }
  }, [id]);

  useEffect(() => {
    // Fetch now, then keep the page current during a lab.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  if (!data) {
    return (
      <main className={styles.root}>
        <div className={styles.home}>
          {error ? <div className={styles.notice} role="alert"><p>{error}</p><button type="button" className={styles.secondary} onClick={() => void load()}>Try again</button></div> : <p>Loading the class…</p>}
        </div>
      </main>
    );
  }

  const { assignment: a, perExercise, marks, checkIn, same, maxMark } = data;
  const count = marks.length;
  const name = new Map(marks.map((m) => [m.userId, m.name]));
  const names = (ids: string[]) => ids.map((x) => name.get(x) ?? "Student").join(", ");
  const worst = [...perExercise].sort((x, y) => y.stuck - x.stuck)[0];
  const sittings = data.sittings;
  const writing = marks.filter((m) => sittings?.[m.userId]?.status === "writing").length;
  const done = marks.filter((m) => sittings?.[m.userId]?.status === "done").length;
  const started = sittings ? writing + done : marks.filter((m) => m.cells.some((c) => c !== "none")).length;
  const when =
    data.state === "upcoming" && a.opensAt ? `Opens ${formatDue(a.opensAt)}`
    : !a.dueAt ? "No deadline"
    : sittings ? `${a.timeLimitMinutes} minute test, ${data.state === "closed" ? "closed" : "closes"} ${formatDue(a.dueAt)}`
    : `${data.state === "open" ? "Due" : "Was due"} ${formatDue(a.dueAt)}${data.state === "late" ? ", late work accepted" : ""}`;

  return (
    <main className={styles.root}>
      <header className={styles.bar}>
        <a className={styles.back} style={{ textDecoration: "none" }} href={`/course/${courseId}`}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 3L5 9l6 6" /></svg>
          Class
        </a>
        <span className={styles.barEnd}>
          <a className={styles.secondary} href={`/course/${courseId}/assignment/${id}?view=try`}>Try it</a>
          <SendMarks id={id} />
          <a className={styles.secondary} href={`/api/courses/assignments/${id}?view=csv`} download>Download marks</a>
          <ThemeToggle />
        </span>
      </header>
      <div className={styles.home}>
        <div style={{ flex: "1 1 100%" }}>
          {error ? <p role="alert" style={{ marginBottom: 12 }}>Not updating right now. Showing the last numbers received.</p> : null}
          <h1 style={{ fontSize: 34, lineHeight: 1.15 }}>{a.title}</h1>
          <p className={styles.soft} style={{ marginTop: 4 }}>{when}. {started} of {count} student{count === 1 ? "" : "s"} started{sittings ? `, ${writing} writing now, ${done} handed in` : ""}.</p>
          {data.waiting ? <p className={styles.soft}>Marking {data.waiting} answer{data.waiting === 1 ? "" : "s"}. This page updates by itself.</p> : null}
          {writing ? <MoreTime id={id} everyone={writing} onDone={load} /> : null}
        </div>
        {!count ? (
          <section className={styles.panel}><p>No students have joined this class yet. Share the join link from the class page.</p></section>
        ) : (
          <>
            <section className={`${styles.panel} ${styles.main}`}>
              <h2 style={{ fontSize: 20 }}>{sittings ? "Questions" : "Exercises"}</h2>
              <div className={styles.scroll}>
                <table className={styles.table}>
                  <thead><tr><th scope="col">{sittings ? "Question" : "Exercise"}</th><th scope="col" style={{ width: "42%" }}>{sittings ? "Right" : "Solved by"}</th>{sittings ? null : <th scope="col" className={styles.num}>Stuck</th>}<th scope="col" className={styles.num}>{sittings ? "No marked answer" : "Not started"}</th></tr></thead>
                  <tbody>
                    {perExercise.map((e) => (
                      <tr key={e.id}>
                        <th scope="row">{e.title}</th>
                        <td>
                          <div className={styles.barCell}>
                            <div className={styles.meter} aria-hidden="true"><div style={{ width: `${(e.solved / count) * 100}%` }} /></div>
                            <span>{e.solved}</span>
                          </div>
                        </td>
                        {sittings ? null : <td className={styles.num} style={{ fontWeight: worst?.stuck && e.id === worst.id ? 700 : 400 }}>{e.stuck}</td>}
                        <td className={styles.num}>{e.notStarted}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {sittings ? null : worst?.stuck ? (
                <p className={styles.block}><strong>Start here in class:</strong> {worst.stuck} student{worst.stuck === 1 ? " is" : "s are"} stuck on {worst.title}.</p>
              ) : null}
              <p className={styles.soft} style={{ marginTop: 12, fontSize: 14 }}>{sittings ? "Answers are marked once a student has handed in." : "Stuck means three or more tries without passing every test."}</p>
            </section>
            {sittings && !same.length ? null : <aside className={styles.side}>
              {sittings ? null : <section className={styles.panel}>
                <h2 style={{ fontSize: 20 }}>Check in with</h2>
                {checkIn.length ? (
                  <ul className={styles.people}>
                    {checkIn.slice(0, 8).map((c, i) => <li key={i}><strong>{names(c.userIds)}</strong><span className={styles.soft}>{c.reason}</span></li>)}
                  </ul>
                ) : <p className={styles.soft} style={{ marginTop: 8 }}>Nobody needs a nudge right now.</p>}
                {checkIn.length > 8 ? <p className={styles.soft} style={{ marginTop: 10 }}>And {checkIn.length - 8} more in the list below.</p> : null}
              </section>}
              {same.length ? (
                <section className={styles.panel}>
                  <h2 style={{ fontSize: 18 }}>Same code</h2>
                  <ul className={styles.people}>
                    {same.map((s, i) => <li key={i}><strong>{names(s.userIds)}</strong><span className={styles.soft}>{s.title}</span></li>)}
                  </ul>
                  <p className={styles.soft} style={{ marginTop: 10, fontSize: 14 }}>A reason to ask, not proof of copying. Students may have worked together, or used the same notes.</p>
                </section>
              ) : null}
            </aside>}
            <section className={styles.panel} style={{ flex: "1 1 100%", minWidth: 0 }}>
              <h2 style={{ fontSize: 20 }}>Students</h2>
              <div className={styles.scroll}>
                <table className={`${styles.table} ${styles.names}`}>
                  <thead>
                    <tr>
                      <th scope="col">Student</th>
                      {sittings ? <th scope="col">Test</th> : null}
                      {data.exercises.map((e) => <th key={e.id} scope="col">{e.title}</th>)}
                      <th scope="col" className={styles.num}>Mark of {maxMark}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {marks.map((m) => (
                      <tr key={m.userId}>
                        <th scope="row">{m.name}{m.studentId && m.studentId !== m.name ? <span className={styles.rowNote} style={{ display: "block", fontWeight: 400 }}>{m.studentId}</span> : null}</th>
                        {sittings ? <td>{sittingText(sittings[m.userId])}<MoreTime id={id} userId={m.userId} name={m.name} finished={sittings[m.userId]?.status === "done"} closed={data.state === "closed"} onDone={load} /></td> : null}
                        {m.cells.map((c, i) => <td key={i} className={c === "solved" ? styles.cellSolved : c === "stuck" ? styles.cellStuck : undefined}>{sittings && c === "none" ? <span className={styles.soft}>{sittings[m.userId]?.status === "done" ? "No mark" : ""}</span> : data.exercises[i].pick && c !== "none" ? (c === "solved" ? "Right" : "Not right") : sittings && c === "trying" ? "Not solved" : CELL[c as keyof typeof CELL] || <span className={styles.soft}>Not started</span>}</td>)}
                        <td className={styles.num}>{sittings && sittings[m.userId]?.status !== "done" ? "" : m.mark}{m.late ? <span className={styles.rowNote} style={{ display: "block" }}>some late</span> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
