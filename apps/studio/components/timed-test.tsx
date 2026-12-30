"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import type { EditorView } from "@codemirror/view";
import ThemeToggle from "@wiserfiles/ui/theme-toggle";
import ChoiceOptions from "./choice-options";
import { LatexEditor } from "./latex-editor";
import { TouchKeys } from "./touch-keys";
import base from "./learn-studio.module.css";
import styles from "./timed-test.module.css";
import { exerciseMark } from "@/lib/assignments";
import { formatDue } from "@/lib/due";
import { explainError, type ErrorHelp } from "@/lib/error-help";
import type { TestView } from "@/lib/timed-test-store";

type Item = TestView["exercises"][number];
type Clock = { writing: boolean; remainingMs: number };
type Codes = Record<number, string>;

/** How often typing goes to the server, and how often to ask about extra time. */
const SAVE_EVERY = 5_000;
const ASK_EVERY = 30_000;

const plain = (s: string) => s.replace(/\s+/g, "");
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** Typing that has not reached the server yet, kept on this computer in case
 *  it loses power or the page is closed. */
const local = {
  key: (sitting: string, id: number) => `studio-test:${sitting}:${id}`,
  get(sitting: string, id: number) { try { return localStorage.getItem(this.key(sitting, id)); } catch { return null; } },
  set(sitting: string, id: number, code: string) { try { localStorage.setItem(this.key(sitting, id), code); } catch { /* storage blocked */ } },
  clear(sitting: string, id: number) { try { localStorage.removeItem(this.key(sitting, id)); } catch { /* storage blocked */ } },
};

async function send(url: string, body: unknown, keepalive = false) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || "Something went wrong. Try again.");
  return data;
}

function Back({ courseId }: { courseId: number }) {
  return (
    <a className={base.back} style={{ textDecoration: "none" }} href={`/course/${courseId}`}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 3L5 9l6 6" /></svg>
      Class
    </a>
  );
}

export default function TimedTest({ courseId, id }: { courseId: number; id: number }) {
  const url = `/api/courses/assignments/${id}/test`;
  const [view, setView] = useState<TestView | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  // A lecturer's try-out runs only in the browser.
  const [tried, setTried] = useState<"" | "writing" | "finished">("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      setView(json);
      setError("");
    } catch (e) {
      setError((e instanceof Error && e.message) || "The test could not be loaded.");
    }
  }, [url]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // The page moves on by itself when the test opens, closes or is marked.
  const phase = view?.phase;
  const waiting = phase === "upcoming" || (phase === "finished" && !view?.results);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 20_000);
    return () => clearInterval(timer);
  }, [waiting, load]);

  async function start() {
    if (view?.isTeacher) return setTried("writing");
    setStarting(true);
    try {
      setView(await send(url, { action: "start" }));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The test could not be started. Try again.");
    } finally {
      setStarting(false);
    }
  }

  if (view && (phase === "writing" || tried === "writing")) {
    return <Writing key={view.startedAt} courseId={courseId} url={url} view={view} onDone={() => (view.isTeacher ? setTried("finished") : void load())} />;
  }
  if (view?.results) return <Results courseId={courseId} view={view} />;

  const t = view?.test;
  const left = t?.dueAt ? Math.floor((Date.parse(t.dueAt) - Date.now()) / 60_000) : Infinity; // eslint-disable-line react-hooks/purity
  return (
    <main className={base.root}>
      <header className={base.bar}><Back courseId={courseId} /><span className={base.barEnd}><ThemeToggle /></span></header>
      <div className={styles.start}>
        {error ? (
          <div className={base.notice} role="alert"><p>{error}</p><button type="button" className={base.secondary} onClick={() => void load()}>Try again</button></div>
        ) : null}
        {!view || !t ? (error ? null : <p>Loading the test…</p>) : (
          <>
            <h1>{t.title}</h1>
            {phase === "finished" || tried === "finished" ? (
              <div aria-live="polite" style={{ marginTop: 16 }}>
                <p><strong>{view.isTeacher ? "That was the end of your try. Nothing was saved."
                  : `${view.ranOut ? "Time ran out, and your saved answers were handed in" : "You handed in"} ${formatDue(view.handedInAt!)}.`}</strong></p>
                {view.isTeacher ? <button type="button" className={base.secondary} style={{ marginTop: 20 }} onClick={() => setTried("")}>Start over</button>
                  : <p className={base.soft} style={{ marginTop: 8 }}>{view.othersWriting ? "The test has closed, but someone with extra time is still writing. Your mark appears here when they have finished." : view.marking ? "Your answers are being marked. Your mark appears here in a few minutes." : t.dueAt ? `Your mark appears here after the test closes, ${formatDue(t.dueAt)}.` : "Your mark appears here after the test closes."}</p>}
              </div>
            ) : phase === "missed" ? (
              <p style={{ marginTop: 16 }}>This test closed {t.dueAt ? formatDue(t.dueAt) : "already"} and you didn&apos;t take it. If something stopped you, talk to your lecturer.</p>
            ) : (
              <>
                <dl className={styles.facts}>
                  <div><dt>Time</dt><dd>{t.minutes} min</dd></div>
                  <div><dt>Questions</dt><dd>{t.questions}</dd></div>
                  <div><dt>Marks</dt><dd>{t.marks}</dd></div>
                  {t.dueAt ? <div><dt>Closes</dt><dd>{formatDue(t.dueAt)}</dd></div> : null}
                </dl>
                <ul className={styles.rules}>
                  <li>The clock starts when you press Start. It keeps running if you close the page.</li>
                  <li>Your answers are saved as you type. When the time is up, they are handed in for you.</li>
                  {t.choices < t.questions ? <li>You can run your code as often as you like.</li> : null}
                  <li>Marks are shown after the test closes.</li>
                </ul>
                {phase === "upcoming" ? <p><strong>Opens {formatDue(t.opensAt!)}.</strong> This page changes by itself when it does.</p> : (
                  <>
                    {!view.isTeacher && left < t.minutes ? <p className={styles.short}><strong>You will have about {count(Math.max(left, 0), "minute")}, not {t.minutes}.</strong> The test closes for everyone {formatDue(t.dueAt!)}.</p> : null}
                    <button type="button" className={base.primary} disabled={starting} onClick={() => void start()}>{starting ? "Starting…" : view.isTeacher ? "Try the test" : "Start the test"}</button>
                    {view.isTeacher ? <p className={base.soft} style={{ marginTop: 12 }}>You see what a student sees. Nothing is saved.</p> : null}
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function Writing({ courseId, url, view, onDone }: { courseId: number; url: string; view: TestView; onDone: () => void }) {
  const { exercises, isTeacher } = view;
  const sitting = `${view.test.id}:${view.startedAt}`;
  const [index, setIndex] = useState(0);
  const dirty = useRef(new Set<number>());
  const [codes, setCodes] = useState<Codes>(() => Object.fromEntries(exercises.map((e) => {
    const kept = isTeacher ? null : local.get(sitting, e.id);
    return [e.id, kept ?? view.answers.find((a) => a.challengeId === e.id)?.code ?? e.starter];
  })));
  const latest = useRef(codes);
  const [saved, setSaved] = useState<"saved" | "saving" | "offline">("saved");
  const [problem, setProblem] = useState("");
  const [endsAt, setEndsAt] = useState(() => Date.now() + (isTeacher ? view.test.minutes * 60_000 : view.remainingMs));
  const [left, setLeft] = useState(() => endsAt - Date.now());
  const [handing, setHanding] = useState(false);
  const busy = useRef<Promise<unknown>>(Promise.resolve());
  const finishing = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);

  // What this computer kept from before a crash still has to be sent.
  useEffect(() => {
    if (isTeacher) return;
    for (const e of exercises) if (local.get(sitting, e.id) !== null) dirty.current.add(e.id);
  }, [exercises, isTeacher, sitting]);

  /** One request at a time, so an older save can't land on a newer one. */
  const talk = useCallback((action: "save" | "hand-in", atZero = false, keepalive = false): Promise<Clock> => {
    const next = busy.current.catch(() => undefined).then(async () => {
      const sending = [...dirty.current].map((challengeId) => ({ challengeId, code: latest.current[challengeId] }));
      if (sending.length) setSaved("saving");
      try {
        const clock: Clock = await send(url, { action, atZero, answers: sending }, keepalive);
        for (const a of sending) {
          if (latest.current[a.challengeId] !== a.code) continue;
          dirty.current.delete(a.challengeId);
          local.clear(sitting, a.challengeId);
        }
        setSaved(dirty.current.size ? "saving" : "saved");
        setProblem("");
        setEndsAt(Date.now() + clock.remainingMs);
        return clock;
      } catch (e) {
        setSaved("offline");
        // A refusal has words of its own; a lost connection does not.
        setProblem(e instanceof TypeError ? "" : e instanceof Error ? e.message : "");
        throw e;
      }
    });
    busy.current = next;
    return next;
  }, [sitting, url]);

  const finish = useCallback(async (atZero: boolean) => {
    if (finishing.current) return;
    if (isTeacher) return onDone();
    finishing.current = true;
    setHanding(true);
    // At zero the server hands in what it has even if this never gets through.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const clock = await talk("hand-in", atZero);
        if (clock.writing) break; // The lecturer gave more time.
        for (const e of exercises) local.clear(sitting, e.id);
        return onDone();
      } catch {
        if (!atZero) break;
        await new Promise((r) => setTimeout(r, 2_000));
      }
    }
    finishing.current = false;
    setHanding(false);
  }, [exercises, isTeacher, onDone, sitting, talk]);

  useEffect(() => {
    const tick = () => {
      const now = endsAt - Date.now();
      setLeft(now);
      if (now <= 0) void finish(true);
    };
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [endsAt, finish]);

  useEffect(() => {
    if (isTeacher) return;
    let asked = Date.now();
    const check = () => {
      if (finishing.current || (!dirty.current.size && Date.now() - asked < ASK_EVERY)) return;
      asked = Date.now();
      // Handed in from another tab, or by the clock.
      void talk("save").then((c) => { if (!c.writing) onDone(); }, () => undefined);
    };
    const timer = setInterval(check, SAVE_EVERY);
    const leaving = () => { if (document.hidden && dirty.current.size && !finishing.current) void talk("save", false, true).catch(() => undefined); };
    document.addEventListener("visibilitychange", leaving);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", leaving); };
  }, [isTeacher, onDone, talk]);

  function change(id: number, code: string) {
    if (latest.current[id] === code) return;
    latest.current = { ...latest.current, [id]: code };
    setCodes(latest.current);
    if (isTeacher) return;
    dirty.current.add(id);
    local.set(sitting, id, code);
    setSaved((s) => (s === "offline" ? s : "saving"));
  }

  const item = exercises[index];
  const answered = (e: Item) => Boolean(plain(codes[e.id])) && plain(codes[e.id]) !== plain(e.starter);
  const blank = exercises.filter((e) => !answered(e)).length;
  const next = index + 1 < exercises.length ? () => setIndex(index + 1) : undefined;
  const minutes = Math.ceil(left / 60_000);
  return (
    <main className={`${base.root} ${base.lesson} ${styles.writing}`}>
      <header className={`${base.bar} ${styles.bar}`}>
        {isTeacher ? <Back courseId={courseId} /> : null}
        <strong>{view.test.title}</strong>
        <span className={base.barEnd}>
          <span className={`${base.soft} ${styles.saved}`} role="status">
            {isTeacher ? "Nothing is saved" : saved === "saved" ? "All answers saved" : saved === "saving" ? "Saving…" : problem || "No connection. Trying again…"}
          </span>
          <span className={`${styles.clock} ${left < 300_000 ? styles.low : ""}`} role="timer" aria-label={`${clockText(left)} left`}>{clockText(left)}</span>
          <ThemeToggle />
          <button type="button" className={`${base.secondary} ${styles.hand}`} disabled={handing} onClick={() => dialog.current?.showModal()}>Hand in</button>
        </span>
        {/* Said once at five minutes and once at one, not every second. */}
        <span className="sr-only" role="alert">{left > 0 && minutes === 5 ? "5 minutes left." : left > 0 && minutes === 1 ? "1 minute left." : ""}</span>
      </header>
      <QuestionNav exercises={exercises} index={index} onPick={setIndex} note={(e) => (answered(e) ? "Answered" : count(e.points, "mark"))} look={(e) => (answered(e) ? styles.answered : "")} />
      {item.pick ? (
        <Choice key={item.id} item={item} number={index + 1}>
          <ChoiceOptions id={item.id} options={item.options ?? []} pick={item.pick} code={codes[item.id]} locked={handing || left <= 0} onChange={(c) => change(item.id, c)} />
          <div className={styles.turn}>
            {index ? <button type="button" className={base.secondary} onClick={() => setIndex(index - 1)}>Back</button> : null}
            {next ? <button type="button" className={base.primary} onClick={next}>Next question</button> : null}
          </div>
        </Choice>
      ) : <Question key={item.id} item={item} partMarks={view.test.partMarks} code={codes[item.id]} locked={handing || left <= 0} onChange={(c) => change(item.id, c)} onNext={next} />}
      <dialog ref={dialog} className={base.dialog} aria-labelledby="hand-in-title">
        <h2 id="hand-in-title">Hand in now?</h2>
        <p>{blank ? `${blank === exercises.length ? "You haven't answered any question" : `${count(blank, "question")} ${blank === 1 ? "has" : "have"} no answer`} yet. ` : ""}You have {clockText(left)} left, and you can&apos;t change your answers after this.</p>
        <div className={base.dialogActions}>
          <button type="button" className={base.primary} disabled={handing} onClick={() => { dialog.current?.close(); void finish(false); }}>Hand in</button>
          <button type="button" className={base.secondary} onClick={() => dialog.current?.close()}>Keep writing</button>
        </div>
      </dialog>
    </main>
  );
}

/** Names while they fit, numbers in a long test. */
function QuestionNav({ exercises, index, onPick, note, look }: { exercises: Item[]; index: number; onPick: (i: number) => void; note: (e: Item) => string; look: (e: Item) => string }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => { nav.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [index]);
  const long = exercises.length > 8;
  return (
    <nav ref={nav} className={long ? styles.numbers : base.tabs} aria-label="Questions">
      {exercises.map((e, i) => long ? (
        <button key={e.id} type="button" className={look(e)} aria-label={`Question ${i + 1}, ${note(e)}`} aria-current={i === index ? "step" : undefined} onClick={() => onPick(i)}>{i + 1}</button>
      ) : (
        <button key={e.id} type="button" aria-current={i === index ? "step" : undefined} onClick={() => onPick(i)}>
          <span className={base.tabName}>{i + 1}. {e.title}</span>
          <span className={base.rowNote}>{note(e)}</span>
        </button>
      ))}
    </nav>
  );
}

function Choice({ item, number, children }: { item: Item; number: number; children: React.ReactNode }) {
  return (
    <section className={styles.single} aria-label="Question">
      <div>
        <h1>Question {number}</h1>
        <p className={base.soft}>{count(item.points, "mark")}</p>
        <div className={`challenge-markdown ${base.prose}`} style={{ marginTop: 14 }}><ReactMarkdown>{item.statement}</ReactMarkdown></div>
        {children}
      </div>
    </section>
  );
}

function Task({ item, children }: { item: Item; children?: React.ReactNode }) {
  return (
    <section className={base.task} aria-label="Question">
      <h1>{item.title}</h1>
      <div className={`challenge-markdown ${base.prose}`} style={{ marginTop: 12 }}><ReactMarkdown>{item.statement}</ReactMarkdown></div>
      {item.sample ? <><p className={base.label}>Example input</p><pre className={base.code}>{item.sample.trimEnd()}</pre></> : null}
      {children}
    </section>
  );
}

type Outcome = { kind: "ran"; output: string } | { kind: "error"; help: ErrorHelp } | { kind: "failed"; message: string };

function Question({ item, partMarks, code, locked, onChange, onNext }: { item: Item; partMarks: boolean; code: string; locked: boolean; onChange: (code: string) => void; onNext?: () => void }) {
  const viewRef = useRef<EditorView | null>(null);
  const [typing, setTyping] = useState(false);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function run() {
    setRunning(true);
    try {
      const path = item.language === "python" ? "main.py" : "main.cpp";
      const data = await send("/api/run-code", { language: item.language, files: [{ path, content: code }], mainPath: path, stdin: item.sample });
      setOutcome(data.exitCode === 0 ? { kind: "ran", output: data.output || "" } : { kind: "error", help: explainError(data.error || "Your program stopped with an error.", item.language) });
    } catch (e) {
      setOutcome({ kind: "failed", message: e instanceof Error ? e.message : "Something went wrong. Try again." });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className={base.columns}>
      <Task item={item}>
        <p className={base.soft} style={{ marginTop: 20, maxWidth: "38em" }}>
          Run uses {item.sample ? "the example input" : "no input"}. Marking tries your program with other inputs too.{partMarks ? "" : " You get the marks when every one is right."}
        </p>
      </Task>
      <section className={base.work} aria-label="Your code">
        <div className={base.editor} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}>
          <LatexEditor value={code} onChange={onChange} readOnly={locked} language={item.language} theme="studio-dark" fontSize={16} onViewReady={(v) => { viewRef.current = v; }} className="studio-editor-codemirror" />
        </div>
        {typing ? <div className={base.touchKeys}><TouchKeys getView={() => viewRef.current} language={item.language} /></div> : null}
        <div className={base.actions}>
          <button type="button" className={base.dark} disabled={running || !code.trim()} onClick={() => void run()}>{running ? "Running…" : "Run"}</button>
          {onNext ? <button type="button" className={base.dark} onClick={onNext}>Next question</button> : null}
        </div>
        <div className={base.result} aria-live="polite">
          {!outcome ? <p className={base.muted}>Run your code to see what it prints.</p>
            : outcome.kind === "ran" ? <><h2>Your program printed</h2><pre className={base.out}>{outcome.output || "(nothing)"}</pre></>
            : outcome.kind === "failed" ? <div className={base.bad}><h2>That didn&apos;t work</h2><p>{outcome.message}</p></div>
            : (
              <div className={base.bad}>
                <h2>{outcome.help.line ? `Look at line ${outcome.help.line}` : "Your program stopped"}</h2>
                {outcome.help.tip ? <p>{outcome.help.tip}</p> : null}
                <pre className={base.out}>{outcome.help.message}</pre>
              </div>
            )}
        </div>
      </section>
    </div>
  );
}

function Results({ courseId, view }: { courseId: number; view: TestView }) {
  const [index, setIndex] = useState(0);
  const { exercises, test } = view;
  const work = (e: Item) => view.results?.find((w) => w.challengeId === e.id);
  const mark = (e: Item) => exerciseMark(e.points, work(e)?.bestPassed ?? 0, work(e)?.testsTotal ?? 0, test.partMarks);
  const total = Math.round(exercises.reduce((n, e) => n + mark(e), 0) * 10) / 10;
  const item = exercises[index];
  const w = work(item);
  return (
    <main className={`${base.root} ${base.lesson}`}>
      <header className={base.bar}>
        <Back courseId={courseId} />
        <strong>{test.title}</strong>
        <span className={base.soft}>{view.ranOut ? "Handed in when time ran out" : `Handed in ${formatDue(view.handedInAt!)}`}</span>
        <span className={base.barEnd}><strong style={{ fontVariantNumeric: "tabular-nums" }}>{total} of {test.marks} marks</strong> <ThemeToggle /></span>
      </header>
      <QuestionNav exercises={exercises} index={index} onPick={setIndex} note={(e) => `${mark(e)} of ${count(e.points, "mark")}`} look={(e) => (mark(e) === e.points ? styles.answered : styles.lost)} />
      {item.pick ? (
        <Choice key={item.id} item={item} number={index + 1}>
          <ChoiceOptions id={item.id} options={item.options ?? []} pick={item.pick} code={view.answers.find((a) => a.challengeId === item.id)?.code ?? ""} right={view.key?.[item.id] ?? []} />
          <p style={{ marginTop: 20 }}><strong>{mark(item)} of {count(item.points, "mark")}</strong>{w ? "" : ". You didn't answer this one."}</p>
        </Choice>
      ) : <div className={base.columns}>
        <Task item={item} />
        <section className={base.work} aria-label="Your answer">
          <div className={base.editor}>
            <LatexEditor key={item.id} value={view.answers.find((a) => a.challengeId === item.id)?.code ?? ""} onChange={() => undefined} readOnly language={item.language} theme="studio-dark" fontSize={16} className="studio-editor-codemirror" />
          </div>
          <div className={base.result} style={{ minHeight: 110 }}>
            <h2>{w ? `${w.bestPassed} of ${w.testsTotal} tests passed` : "No answer"}</h2>
            <p>{mark(item)} of {count(item.points, "mark")}</p>
          </div>
        </section>
      </div>}
    </main>
  );
}
