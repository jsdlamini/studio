"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { LatexEditor } from "./latex-editor";
import { TouchKeys } from "./touch-keys";
import type { EditorView } from "@codemirror/view";
import ThemeToggle from "@wiserfiles/ui/theme-toggle";
import { useAuth } from "@clerk/nextjs";
import { readStorage, writeStorage } from "@/lib/browser-store";
import styles from "./learn-studio.module.css";
import { WellDone } from "./drawings";
import { exerciseMark, isSolved, type Exercise } from "@/lib/assignments";
import type { Assignment } from "@/lib/assignment-store";
import { formatDue } from "@/lib/due";
import { explainError, type ErrorHelp } from "@/lib/error-help";

type Item = Exercise & { statement: string; starter: string; sample: string };
type Work = { challengeId: number; attempts: number; bestPassed: number; testsTotal: number; bestCode: string; late: boolean };
type Data = { assignment: Assignment; state: "upcoming" | "open" | "late" | "closed"; isTeacher: boolean; exercises: Item[]; work: Work[] };
type Outcome =
  | { kind: "ran"; output: string }
  | { kind: "error"; help: ErrorHelp; passed?: number; total?: number }
  | { kind: "wrong"; input: string; expected: string; actual: string; passed: number; total: number }
  | { kind: "solved"; late: boolean; stamps: string[] }
  | { kind: "failed"; message: string };

async function send(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || "Something went wrong. Try again.");
  return data;
}

export default function AssignmentWork({ courseId, id }: { courseId: number; id: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  // Drafts belong to one person, so wait until we know who this is.
  const { isLoaded, userId } = useAuth();

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/courses/assignments/${id}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      const next = json as Data;
      setData(next);
      const first = next.exercises.findIndex((e) => !isSolved(next.work.find((w) => w.challengeId === e.id)));
      setIndex(Math.max(0, first));
      setError("");
    } catch (e) {
      setError((e instanceof Error && e.message) || "The assignment could not be loaded.");
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (error || !data || !isLoaded) {
    return (
      <main className={styles.root}>
        <div className={styles.home}>
          {error ? (
            <div className={styles.notice} role="alert">
              <p>{error}</p>
              <button type="button" className={styles.secondary} onClick={() => void load()}>Try again</button>
              <a className={styles.secondary} href={`/course/${courseId}`}>Back to class</a>
            </div>
          ) : <p>Loading the assignment…</p>}
        </div>
      </main>
    );
  }

  const { assignment, exercises, work, state } = data;
  const item = exercises[index];
  const mark = exercises.reduce((n, e) => {
    const w = work.find((x) => x.challengeId === e.id);
    return n + exerciseMark(e.points, w?.bestPassed ?? 0, w?.testsTotal ?? 0, assignment.partMarks);
  }, 0);
  const total = exercises.reduce((n, e) => n + e.points, 0);

  return (
    <main className={`${styles.root} ${styles.lesson}`}>
      <header className={styles.bar}>
        <a className={styles.back} style={{ textDecoration: "none" }} href={`/course/${courseId}`}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 3L5 9l6 6" /></svg>
          Class
        </a>
        <strong>{assignment.title}</strong>
        <span className={styles.soft}>
          {data.isTeacher ? "Trying it as a student, nothing is saved" : dueText(assignment, state)}
        </span>
        <span className={styles.barEnd} style={{ fontVariantNumeric: "tabular-nums" }}>{Math.round(mark * 10) / 10} of {total} marks <ThemeToggle /></span>
      </header>
      <nav className={styles.tabs} aria-label="Exercises">
        {exercises.map((e, i) => {
          const w = work.find((x) => x.challengeId === e.id);
          return (
            <button key={e.id} type="button" aria-current={i === index ? "step" : undefined} onClick={() => setIndex(i)}>
              <span className={styles.tabName}>{i + 1}. {e.title}</span>
              <span className={styles.rowNote}>{isSolved(w) ? "Solved" : w?.attempts ? `${w.bestPassed} of ${w.testsTotal} tests` : `${e.points} marks`}</span>
            </button>
          );
        })}
      </nav>
      <ExerciseScreen
        key={item.id}
        assignmentId={id}
        draftKey={`studio-assignment-draft:${userId || "guest"}:${id}:${item.id}`}
        item={item}
        partMarks={assignment.partMarks}
        work={work.find((w) => w.challengeId === item.id)}
        closed={state === "closed" && !data.isTeacher}
        onWork={(next) => setData((d) => (d ? { ...d, work: next } : d))}
        onNext={index + 1 < exercises.length ? () => setIndex(index + 1) : undefined}
      />
    </main>
  );
}

function dueText(a: Assignment, state: Data["state"]): string {
  if (!a.dueAt) return "No deadline";
  if (state === "closed") return `Closed ${formatDue(a.dueAt)}`;
  if (state === "late") return `Was due ${formatDue(a.dueAt)}. New work is marked as late.`;
  return `Due ${formatDue(a.dueAt)}`;
}

function ExerciseScreen({ assignmentId, draftKey, item, partMarks, work, closed, onWork, onNext }: {
  assignmentId: number; /** Where code that is not handed in yet is kept. */ draftKey: string; item: Item; partMarks: boolean; work?: Work; closed: boolean; onWork: (w: Work[]) => void; onNext?: () => void;
}) {
  const [draft] = useState(() => (closed ? null : readStorage(draftKey)));
  const [code, setCode] = useState(draft ?? (work?.bestCode || item.starter));
  const [version, setVersion] = useState(0);
  const [typing, setTyping] = useState(false);
  const viewRef = useRef<EditorView | null>(null);
  const [busy, setBusy] = useState<"" | "run" | "submit">("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // Kept as it is typed: a refresh or another exercise must not lose it.
  function edit(next: string) {
    setCode(next);
    writeStorage(draftKey, next === (work?.bestCode || item.starter) ? null : next);
  }

  async function act(kind: "run" | "submit") {
    setBusy(kind);
    try {
      if (kind === "run") {
        const path = item.language === "python" ? "main.py" : "main.cpp";
        const data = await send("/api/run-code", { language: item.language, files: [{ path, content: code }], mainPath: path, stdin: item.sample });
        setOutcome(data.exitCode === 0 ? { kind: "ran", output: data.output || "" } : { kind: "error", help: explainError(data.error || "Your program stopped with an error.", item.language) });
        return;
      }
      const data = await send(`/api/courses/assignments/${assignmentId}`, { challengeId: item.id, code });
      onWork(data.work);
      // It is in the account now, so the copy here is no longer needed.
      if ((data.work as Work[]).some((w) => w.challengeId === item.id && w.bestCode === code)) writeStorage(draftKey, null);
      if (!data.failure) setOutcome({ kind: "solved", late: data.late, stamps: data.stamps ?? [] });
      else if (data.failure.exitCode !== 0) {
        setOutcome({ kind: "error", help: explainError(data.failure.error || "Your program stopped with an error.", item.language), passed: data.passed, total: data.total });
      } else setOutcome({ kind: "wrong", ...data.failure, passed: data.passed, total: data.total });
    } catch (e) {
      setOutcome({ kind: "failed", message: e instanceof Error ? e.message : "Something went wrong. Try again." });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className={styles.columns}>
      <section className={styles.task} aria-label="Question">
        <h1>{item.title}</h1>
        <div className={`challenge-markdown ${styles.prose}`} style={{ marginTop: 12 }}><ReactMarkdown>{item.statement}</ReactMarkdown></div>
        {item.sample ? (
          <>
            <p className={styles.label}>Example input</p>
            <pre className={styles.code}>{item.sample.trimEnd()}</pre>
          </>
        ) : null}
        <p className={styles.soft} style={{ marginTop: 20, maxWidth: "38em" }}>
          Run uses the example input. Submit checks your program with other inputs too. You can submit as often as you like, and your best result counts.{partMarks ? "" : " You get the marks when every test passes."}
        </p>
      </section>
      <section className={styles.work} aria-label="Your code">
        <div className={styles.editor} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}>
          <LatexEditor key={version} value={code} onChange={edit} readOnly={closed} language={item.language} theme="studio-dark" fontSize={16} onViewReady={(view) => { viewRef.current = view; }} className="studio-editor-codemirror" />
        </div>
        {typing ? <div className={styles.touchKeys}><TouchKeys getView={() => viewRef.current} language={item.language} /></div> : null}
        <div className={styles.actions}>
          <button type="button" className={styles.dark} disabled={busy !== ""} onClick={() => void act("run")}>{busy === "run" ? "Running…" : "Run"}</button>
          <button type="button" className={styles.primary} disabled={busy !== "" || closed} onClick={() => void act("submit")}>{busy === "submit" ? "Marking…" : "Submit"}</button>
          {closed ? <span className={styles.muted}>The deadline has passed.</span> : (
            <button type="button" className={styles.plain} onClick={() => {
              if (code !== item.starter && !window.confirm("Clear your code and start again? Work you submitted is kept.")) return;
              edit(item.starter);
              setVersion((v) => v + 1);
              setOutcome(null);
            }}>Start again</button>
          )}
        </div>
        <div className={styles.result} aria-live="polite">
          {outcome?.kind === "solved" ? <WellDone className={styles.burst} /> : null}
          <Result outcome={outcome} work={work} title={item.title} />
          {outcome?.kind === "solved" && onNext ? <button type="button" className={`${styles.primary} ${styles.next}`} onClick={onNext}>Next exercise</button> : null}
        </div>
      </section>
    </div>
  );
}

function Result({ outcome, work, title }: { outcome: Outcome | null; work?: Work; title: string }) {
  if (!outcome) {
    return (
      <p className={styles.muted}>
        {isSolved(work) ? "You solved this one." : work?.attempts ? `Your best so far passes ${work.bestPassed} of ${work.testsTotal} tests.` : "Run your code to see what it prints."}
      </p>
    );
  }
  if (outcome.kind === "ran") return <><h2>Your program printed</h2><pre className={styles.out}>{outcome.output || "(nothing)"}</pre></>;
  if (outcome.kind === "failed") return <div className={styles.bad}><h2>That didn&apos;t work</h2><p>{outcome.message}</p></div>;
  if (outcome.kind === "solved") return <><h2 className={styles.won}>Well done</h2><p>{title} passes every test. {outcome.late ? "Saved as late work." : "Your work is saved."}{outcome.stamps.length ? ` New stamp: ${outcome.stamps.join(" and ")}.` : ""}</p></>;
  if (outcome.kind === "error") {
    return (
      <div className={styles.bad}>
        <h2>{outcome.help.line ? `Look at line ${outcome.help.line}` : "Your program stopped"}</h2>
        {outcome.help.tip ? <p>{outcome.help.tip}</p> : null}
        <pre className={styles.out}>{outcome.help.message}</pre>
        {outcome.total ? <p className={styles.muted}>{outcome.passed} of {outcome.total} tests passed.</p> : null}
      </div>
    );
  }
  return (
    <div className={styles.bad}>
      <h2>{outcome.passed} of {outcome.total} tests passed</h2>
      <div className={styles.compare}>
        {outcome.input ? <div><span className={styles.muted}>Input</span><pre className={styles.out}>{outcome.input.trimEnd()}</pre></div> : null}
        <div><span className={styles.muted}>Your program printed</span><pre className={styles.out}>{outcome.actual || "(nothing)"}</pre></div>
        <div><span className={styles.muted}>It should print</span><pre className={styles.out}>{outcome.expected}</pre></div>
      </div>
    </div>
  );
}
