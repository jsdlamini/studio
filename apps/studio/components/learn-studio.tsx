"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { SignInButton, SignUpButton, useUser } from "@clerk/nextjs";
import ThemeToggle from "@wiserfiles/ui/theme-toggle";
import { LatexEditor } from "./latex-editor";
import { TouchKeys } from "./touch-keys";
import type { EditorView } from "@codemirror/view";
import { trackEvent } from "./analytics";
import styles from "./learn-studio.module.css";
import { explainError, type ErrorHelp } from "@/lib/error-help";
import { challengeTests } from "@/lib/learn-check";
import { currentLesson, LEARN_SECTIONS, solvedIn, type LearnLanguage, type LearnLesson } from "@/lib/learn-curriculum";
import { Bird, Fireworks, LESSON_PICTURE, Pin } from "@/components/drawings";
import { formatDue } from "@/lib/due";
import { GOALS, levelFor } from "@/lib/learn-game";
import type { Award, LearnProgress } from "@/lib/learn-store";

type Outcome =
  | { kind: "ran"; output: string }
  | { kind: "error"; output: string; help: ErrorHelp }
  | { kind: "wrong"; output: string; expected: string; input: string; passedBefore: number }
  | { kind: "typed" }
  | { kind: "solved"; output: string; award: Award; stamps: string[]; progress: LearnProgress }
  | { kind: "failed"; message: string };

type Course = { id: number; code: string; title: string };
type Due = { id: number; courseId: number; courseCode: string; title: string; dueAt: string | null; state: string; solved: number; total: number };
type Hint = { text: string; fromTutor: boolean };

const OLD_SOLVED_KEY = "wiserfiles-learn-solved";
const PLACE_KEY = "wiserfiles-learn-place";
const DAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || "Something went wrong. Try again.");
  return data;
}

function readStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* storage blocked: only the convenience is lost */ }
}

export function LearnStudio({ onBack, isSignedIn, userId, resume = false }: { onBack: () => void; isSignedIn: boolean; userId?: string | null; resume?: boolean }) {
  const name = useUser().user?.firstName?.trim();
  const [language, setLanguage] = useState<LearnLanguage>("python");
  const [progress, setProgress] = useState<LearnProgress | null>(null);
  const [loadError, setLoadError] = useState("");
  const [courses, setCourses] = useState<Course[]>([]);
  const [due, setDue] = useState<Due[]>([]);
  const [oldSolved, setOldSolved] = useState<string[]>([]);
  const [open, setOpen] = useState<{ lessonId: string; index: number } | null>(null);
  const [askToSignIn, setAskToSignIn] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/learn/progress?tz=${encodeURIComponent(timeZone())}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setProgress(await res.json());
      setLoadError("");
    } catch {
      setLoadError("Your progress could not be loaded.");
    }
  }, []);

  useEffect(() => {
    // Everything here starts from the browser or the network, after mount.
    /* eslint-disable react-hooks/set-state-in-effect */
    if (readStorage(PLACE_KEY) === "cpp") setLanguage("cpp");
    if (!isSignedIn) return;
    void load();
    fetch("/api/courses", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setCourses(Array.isArray(d?.courses) ? d.courses : []))
      .catch(() => undefined);
    fetch("/api/courses/assignments", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setDue(Array.isArray(d?.assignments) ? d.assignments : []))
      .catch(() => undefined);
    try {
      const old: unknown = JSON.parse(readStorage(OLD_SOLVED_KEY) || "[]");
      if (Array.isArray(old)) setOldSolved(old.filter((k): k is string => typeof k === "string"));
    } catch { /* unreadable old data */ }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [isSignedIn, load]);

  const lessons = useMemo(() => LEARN_SECTIONS.find((s) => s.language === language)?.lessons ?? [], [language]);
  const solved = useMemo(() => new Set(progress?.solved ?? []), [progress]);

  function chooseLanguage(next: LearnLanguage) {
    setLanguage(next);
    writeStorage(PLACE_KEY, next);
  }

  /** The first unsolved exercise of a lesson, or its first when all are done. */
  function openLesson(lesson: LearnLesson) {
    const index = lesson.challenges.findIndex((_, i) => !solved.has(`${lesson.id}:${i}`));
    setOpen({ lessonId: lesson.id, index: Math.max(0, index) });
  }

  // Coming from "Continue" on the front page: open the next exercise once.
  const [resuming, setResuming] = useState(resume);
  useEffect(() => {
    if (!resuming || (isSignedIn && !progress)) return;
    const place = readStorage(PLACE_KEY) === "cpp" ? "cpp" : "python";
    if (place !== language) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setResuming(false);
    const next = currentLesson(lessons, solved);
    if (next) openLesson(next);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resuming, progress, language]);

  async function settleOldProgress(mine: boolean) {
    if (mine) {
      try {
        setProgress(await postJson("/api/learn/progress", { importSolved: oldSolved, tz: timeZone() }));
      } catch {
        setLoadError("Your earlier exercises could not be added. Try again.");
        return;
      }
    }
    writeStorage(OLD_SOLVED_KEY, null);
    setOldSolved([]);
  }

  async function changeGoal(goal: number) {
    try {
      setProgress(await postJson("/api/learn/progress", { goal, tz: timeZone() }));
    } catch {
      setLoadError("Your goal could not be changed. Try again.");
    }
  }

  const openLessonData = open ? lessons.find((l) => l.id === open.lessonId) : undefined;
  return (
    <>
      {open && openLessonData ? (
        <LessonScreen
          key={`${open.lessonId}:${open.index}`}
          lesson={openLessonData}
          index={open.index}
          solved={solved}
          isSignedIn={isSignedIn}
          userId={userId}
          name={name}
          nextLesson={lessons[lessons.indexOf(openLessonData) + 1]}
          onOpen={(index) => setOpen({ lessonId: open.lessonId, index })}
          onOpenLesson={openLesson}
          onHome={() => setOpen(null)}
          onSignIn={() => setAskToSignIn(true)}
          onProgress={setProgress}
        />
      ) : (
        <main className={styles.root}>
          <header className={styles.bar}>
            <button type="button" className={styles.back} onClick={onBack}><BackArrow />Studio</button>
            <span className={styles.barTitle}>Learn to code</span>
            <span className={styles.barEnd}>
              <ThemeToggle />
              {!isSignedIn ? (
                <SignInButton mode="modal"><button type="button" className={styles.secondary}>Sign in</button></SignInButton>
              ) : null}
            </span>
          </header>
          <div className={styles.home}>
            <div className={styles.main}>
              {loadError ? (
                <div className={styles.notice} role="alert">
                  <p>{loadError}</p>
                  <button type="button" className={styles.secondary} onClick={() => void load()}>Try again</button>
                </div>
              ) : null}
              {oldSolved.length && progress ? (
                <div className={styles.notice}>
                  <p>This browser has {oldSolved.length} solved exercise{oldSolved.length === 1 ? "" : "s"} from before accounts kept progress. Are they yours?</p>
                  <button type="button" className={styles.secondary} onClick={() => void settleOldProgress(true)}>Yes, add them</button>
                  <button type="button" className={styles.secondary} onClick={() => void settleOldProgress(false)}>No, remove them</button>
                </div>
              ) : null}
              <Continue lessons={lessons} solved={solved} ready={!isSignedIn || progress !== null} onOpen={openLesson} />
              <div className={styles.pathHead}>
                <h2>Your path</h2>
                <div className={styles.switch} role="group" aria-label="Language">
                  {(["python", "cpp"] as const).map((lang) => (
                    <button key={lang} type="button" aria-pressed={language === lang} onClick={() => chooseLanguage(lang)}>
                      {lang === "python" ? "Python" : "C++"}
                    </button>
                  ))}
                </div>
              </div>
              <Path lessons={lessons} solved={solved} onOpen={openLesson} />
            </div>
            <aside className={styles.side}>
              {isSignedIn ? (
                progress ? <LevelPanel progress={progress} onGoal={(g) => void changeGoal(g)} /> : null
              ) : (
                <section className={styles.panel}>
                  <h2 style={{ fontSize: 22 }}>Free to read, free to join</h2>
                  <p className={styles.soft} style={{ margin: "8px 0 18px" }}>
                    An account lets you run your code and keeps your level, goals and streak on every device.
                  </p>
                  <SignUpButton mode="modal"><button type="button" className={styles.primary}>Create a free account</button></SignUpButton>
                </section>
              )}
              {due.length ? (
                <section className={styles.panel}>
                  <h2 style={{ fontSize: 18 }}>To hand in</h2>
                  <ul className={styles.classes}>
                    {due.map((a) => (
                      <li key={a.id}>
                        <a href={`/course/${a.courseId}/assignment/${a.id}`}>
                          <strong>{a.title}</strong><br />
                          <span className={styles.soft}>{a.courseCode}, {a.dueAt ? `${a.state === "late" ? "was due" : "due"} ${formatDue(a.dueAt)}` : "no deadline"}, {a.solved} of {a.total} done</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {courses.length ? (
                <section className={styles.panel}>
                  <h2 style={{ fontSize: 18 }}>Your classes</h2>
                  <ul className={styles.classes}>
                    {courses.slice(0, 6).map((c) => (
                      <li key={c.id}><a href={`/course/${c.id}`}><strong>{c.code}</strong><br /><span className={styles.soft}>{c.title}</span></a></li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </aside>
          </div>
        </main>
      )}
      {askToSignIn ? <SignInDialog onClose={() => setAskToSignIn(false)} /> : null}
    </>
  );
}

function BackArrow() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 3L5 9l6 6" />
    </svg>
  );
}

function Continue({ lessons, solved, ready, onOpen }: { lessons: LearnLesson[]; solved: Set<string>; ready: boolean; onOpen: (l: LearnLesson) => void }) {
  const lesson = currentLesson(lessons, solved);
  if (!ready) return <div className={styles.hero}><p>Finding your place…</p></div>;
  if (!lesson) {
    return (
      <div className={styles.hero}>
        <div><p>Every lesson finished</p><h1>You completed the path</h1></div>
      </div>
    );
  }
  const done = solvedIn(lesson, solved);
  const left = lesson.challenges.length - done;
  return (
    <div className={styles.hero}>
      <div>
        <p>Lesson {lessons.indexOf(lesson) + 1} of {lessons.length}, {left} exercise{left === 1 ? "" : "s"}{done ? " left" : ""}</p>
        <h1>{lesson.title}</h1>
      </div>
      <button type="button" className={styles.primary} onClick={() => onOpen(lesson)}>{done ? "Continue" : "Start"}</button>
    </div>
  );
}

const HUES = [["#2c8078", "#1f625c"], ["#3f6fb0", "#2f568d"], ["#6d5aa6", "#544484"], ["#a94f79", "#863a5e"], ["#cb5450", "#a53d3b"]] as const;

function Path({ lessons, solved, onOpen }: { lessons: LearnLesson[]; solved: Set<string>; onOpen: (l: LearnLesson) => void }) {
  const now = currentLesson(lessons, solved);
  const at = now ? lessons.indexOf(now) : lessons.length;
  const x = (i: number) => (i % 2 ? 78 : 40);
  return (
    <ol className={styles.path}>
      {lessons.map((lesson, i) => {
        const count = solvedIn(lesson, solved);
        const done = count === lesson.challenges.length;
        const isNow = lesson === now;
        const [color, deep] = HUES[[0, 1, 2, 3, 4, 3, 2, 1][i % 8]];
        const next = i < lessons.length - 1;
        return (
          <li key={lesson.id}>
            {next ? (
              <svg aria-hidden="true" className={styles.road} width="120" height="96" viewBox="0 0 120 96"><path d={`M${x(i)} 0C${x(i)} 48 ${x(i + 1)} 48 ${x(i + 1)} 96`} fill="none" stroke={i < at ? color : "var(--ahead)"} strokeWidth="11" /></svg>
            ) : null}
            {isNow ? <svg aria-hidden="true" className={styles.bird} viewBox="-40 -54 80 56" style={{ left: x(i) - 40 }}><Bird /></svg> : null}
            <button type="button" className={styles.row} onClick={() => onOpen(lesson)}>
              <span className={styles.pinBox} style={{ paddingLeft: x(i) - (isNow ? 33 : 26) }}>
                <Pin picture={LESSON_PICTURE[lesson.id.replace(/^\w+-/, "")] ?? "flag"} size={isNow ? 66 : 52} color={color} deep={deep} open={done || isNow || count > 0} />
              </span>
              <span className={styles.rowText}>
                <span className={isNow ? styles.now : undefined}>{lesson.title}</span>
                <span className={styles.rowNote}>
                  {done ? "Finished" : count ? `${count} of ${lesson.challenges.length}` : `${lesson.challenges.length} exercises`}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function LevelPanel({ progress, onGoal }: { progress: LearnProgress; onGoal: (goal: number) => void }) {
  const level = levelFor(progress.xp);
  const circumference = 2 * Math.PI * 39;
  const goalPct = Math.min(100, Math.round((progress.todayXp / progress.goal) * 100));
  return (
    <section className={styles.panel} aria-label="Your progress">
      <div className={styles.level}>
        <svg role="img" aria-label={`Level ${level.level}`} width="92" height="92" viewBox="0 0 92 92" fill="none" strokeWidth="9">
          <circle cx="46" cy="46" r="39" stroke="var(--track)" />
          {level.progress > 0 ? (
            <circle cx="46" cy="46" r="39" stroke="var(--ring)" strokeLinecap="round" strokeDasharray={`${level.progress * circumference} ${circumference}`} transform="rotate(-90 46 46)" />
          ) : null}
          <text x="46" y="56" textAnchor="middle" fontFamily="var(--font-display)" fontWeight="700" fontSize="30" fill="var(--ink)">{level.level}</text>
        </svg>
        <div>
          <h2>{level.title}</h2>
          <p className={styles.soft}>{level.toNext ? `${level.toNext} XP to level ${level.level + 1}` : "Top level"}</p>
        </div>
      </div>
      <div className={styles.block}>
        <div className={styles.split}>
          <strong>Today&apos;s goal</strong>
          <span>{progress.todayXp >= progress.goal ? `Reached, ${progress.todayXp} XP` : `${progress.todayXp} of ${progress.goal} XP`}</span>
        </div>
        <div className={styles.meter} role="img" aria-label={`${goalPct} percent of today's goal`}><div style={{ width: `${goalPct}%` }} /></div>
        <details className={styles.goal}>
          <summary>Change goal</summary>
          <div className={styles.switch} role="group" aria-label="Daily goal">
            {GOALS.map((g, i) => (
              <button key={g} type="button" aria-pressed={progress.goal === g} onClick={() => onGoal(g)}>{["Light", "Steady", "Strong"][i]}, {g}</button>
            ))}
          </div>
        </details>
      </div>
      <div className={styles.block}>
        <div className={styles.split}>
          <strong>{progress.streak ? `${progress.streak}-day streak` : "No streak yet"}</strong>
          <span>{progress.restDays} rest day{progress.restDays === 1 ? "" : "s"} saved</span>
        </div>
        <ul className={styles.week}>
          {progress.week.map((d, i) => (
            <li key={d.day} className={d.day === progress.today ? styles.today : undefined}>
              <div className={d.xp ? styles.active : undefined} role="img" aria-label={`${d.day}: ${d.xp} XP`} />
              {DAY_LETTERS[i]}
            </li>
          ))}
        </ul>
        <p className={styles.soft} style={{ marginTop: 10, fontSize: 14 }}>A rest day keeps your streak if you miss a day. Earn one every 7 days.</p>
      </div>
    </section>
  );
}

function SignInDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <div className={styles.root} style={{ display: "contents" }}>
      <dialog ref={ref} className={styles.dialog} onClose={onClose} aria-labelledby="learn-signin">
        <h2 id="learn-signin">Create a free account to run code</h2>
        <p>Lessons are free to read. An account lets you run your code and keeps your progress.</p>
        {/* Close first: the sign-in window would open underneath this one. */}
        <div className={styles.dialogActions}>
          <SignUpButton mode="modal"><button type="button" className={styles.primary} onClickCapture={() => ref.current?.close()}>Create account</button></SignUpButton>
          <SignInButton mode="modal"><button type="button" className={styles.secondary} onClickCapture={() => ref.current?.close()}>Sign in</button></SignInButton>
          <button type="button" className={styles.secondary} onClick={() => ref.current?.close()}>Keep reading</button>
        </div>
      </dialog>
    </div>
  );
}

type LessonProps = {
  lesson: LearnLesson;
  index: number;
  solved: Set<string>;
  isSignedIn: boolean;
  userId?: string | null;
  name?: string;
  nextLesson?: LearnLesson;
  onOpen: (index: number) => void;
  onOpenLesson: (lesson: LearnLesson) => void;
  onHome: () => void;
  onSignIn: () => void;
  onProgress: (p: LearnProgress) => void;
};

function LessonScreen({ lesson, index, solved, isSignedIn, userId, name, nextLesson, onOpen, onOpenLesson, onHome, onSignIn, onProgress }: LessonProps) {
  const challenge = lesson.challenges[index];
  const key = `${lesson.id}:${index}`;
  const draftKey = `wiserfiles-learn-draft:${userId || "guest"}:${key}`;
  const [code, setCode] = useState(() => readStorage(draftKey) ?? challenge.starter);
  const [editorVersion, setEditorVersion] = useState(0);
  const [typing, setTyping] = useState(false);
  const viewRef = useRef<EditorView | null>(null);
  const [busy, setBusy] = useState<"" | "run" | "check" | "hint">("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [hints, setHints] = useState<Hint[]>([]);
  const [hintError, setHintError] = useState("");
  const firstTime = solvedIn(lesson, solved) === 0;
  const tests = challengeTests(challenge);

  function edit(next: string) {
    setCode(next);
    writeStorage(draftKey, next);
  }

  function reset() {
    if (code !== challenge.starter && !window.confirm("Clear your code and start this exercise again?")) return;
    writeStorage(draftKey, null);
    setCode(challenge.starter);
    setEditorVersion((v) => v + 1);
    setOutcome(null);
  }

  async function act(kind: "run" | "check") {
    if (!isSignedIn) return onSignIn();
    setBusy(kind);
    try {
      if (kind === "run") {
        const path = lesson.language === "python" ? "main.py" : "main.cpp";
        const data = await postJson("/api/run-code", { language: lesson.language, files: [{ path, content: code }], mainPath: path, stdin: tests[0].stdin });
        setOutcome(
          data.exitCode === 0
            ? { kind: "ran", output: data.output || "" }
            : { kind: "error", output: data.output || "", help: explainError(data.error || "Your program stopped with an error.", lesson.language) }
        );
        return;
      }
      const data = await postJson("/api/learn/check", { key, code, tz: timeZone() });
      if (data.result === "error") {
        setOutcome({ kind: "error", output: data.output, help: explainError(data.error, lesson.language) });
      } else if (data.result === "wrong") {
        setOutcome({ kind: "wrong", output: data.output, expected: data.expected, input: data.input, passedBefore: data.passedBefore });
      } else if (data.result === "typed") {
        setOutcome({ kind: "typed" });
      } else {
        setOutcome({ kind: "solved", output: data.output, award: data.award, stamps: data.stamps ?? [], progress: data.progress });
        onProgress(data.progress);
        trackEvent("learn-solve", { userId: userId || "guest", detail: key });
      }
    } catch (error) {
      setOutcome({ kind: "failed", message: error instanceof Error ? error.message : "Something went wrong. Try again." });
    } finally {
      setBusy("");
    }
  }

  async function askForHint() {
    if (!isSignedIn) {
      setHints([{ text: challenge.hint ?? lesson.hint, fromTutor: false }]);
      return;
    }
    setBusy("hint");
    setHintError("");
    try {
      const data = await postJson("/api/learn/hint", { key, code, problem: describeOutcome(outcome) });
      setHints((h) => (h.some((x) => x.text === data.hint) ? h : [...h, { text: data.hint, fromTutor: data.fromTutor }]));
      if (hints.some((x) => x.text === data.hint)) setHintError("No new hint right now. Try running your code, then ask again.");
    } catch (error) {
      setHintError(error instanceof Error ? error.message : "No hint right now. Try again.");
    } finally {
      setBusy("");
    }
  }

  const isLast = index + 1 >= lesson.challenges.length;
  // After a solved exercise the next one opens by itself. Any touch, key or
  // scroll means the student is still looking, and then only the button moves on.
  const goOn = useRef<(() => void) | undefined>(undefined);
  useEffect(() => { goOn.current = isLast ? undefined : () => onOpen(index + 1); });
  const justSolved = outcome?.kind === "solved" && outcome.award.xp > 0;
  useEffect(() => {
    if (!justSolved || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setTimeout(() => goOn.current?.(), 6000);
    const stay = () => clearTimeout(timer);
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, stay, { passive: true }));
    return () => { stay(); events.forEach((e) => window.removeEventListener(e, stay)); };
  }, [justSolved]);
  return (
    <main className={`${styles.root} ${styles.lesson}`}>
      <header className={styles.bar}>
        <button type="button" className={styles.back} onClick={onHome}><BackArrow />Your path</button>
        <strong>{lesson.title}</strong>
        <nav className={styles.steps} aria-label="Exercises">
          {lesson.challenges.map((_, i) => {
            const done = solved.has(`${lesson.id}:${i}`);
            return (
              <button key={i} type="button" onClick={() => onOpen(i)} className={done ? styles.stepDone : undefined}
                aria-current={i === index ? "step" : undefined} aria-label={`Exercise ${i + 1}${done ? ", solved" : ""}`}>
                <span />
              </button>
            );
          })}
        </nav>
        <span className={styles.soft}>{index + 1} of {lesson.challenges.length}</span>
      </header>
      <div className={styles.columns}>
        <section className={styles.task} aria-label="Exercise">
          <details className={styles.read} open={firstTime}>
            <summary>{firstTime ? "Read this first" : "Read the lesson again"}</summary>
            <div className={`challenge-markdown ${styles.prose}`}><ReactMarkdown>{lesson.explanation}</ReactMarkdown></div>
            <p className={styles.label}>Example</p>
            <pre className={styles.code}>{lesson.example.trimEnd()}</pre>
          </details>
          <h1>{challenge.kind === "word" ? "Real-life problem" : `Exercise ${index + 1}`}</h1>
          <div className={`challenge-markdown ${styles.prose}`} style={{ marginTop: 12 }}><ReactMarkdown>{challenge.prompt}</ReactMarkdown></div>
          {tests[0].stdin ? (
            <>
              <p className={styles.label}>For this input</p>
              <pre className={styles.code}>{tests[0].stdin.trimEnd()}</pre>
            </>
          ) : null}
          <p className={styles.label}>Your program should print</p>
          <pre className={styles.code}>{challenge.expectedOutput}</pre>
          <div className={styles.hints}>
            {hints.length ? (
              <ol aria-live="polite">
                {hints.map((h, i) => (
                  <li key={i}><strong>Hint {i + 1}</strong><div className="challenge-markdown"><ReactMarkdown>{h.text}</ReactMarkdown></div></li>
                ))}
              </ol>
            ) : null}
            {hintError ? <p role="alert" style={{ marginBottom: 12 }}>{hintError}</p> : null}
            {hints.length < 3 && !(hints.length && !isSignedIn) ? (
              <button type="button" className={styles.secondary} disabled={busy !== ""} onClick={() => void askForHint()}>
                {busy === "hint" ? "Reading your code…" : hints.length ? "Another hint" : "I'm stuck"}
              </button>
            ) : null}
            {hints.some((h) => h.fromTutor) ? <p className={styles.soft} style={{ marginTop: 10, fontSize: 14 }}>These hints are written by AI and can be wrong.</p> : null}
          </div>
        </section>
        <section className={styles.work} aria-label="Your code">
          <div className={styles.editor} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}>
            <LatexEditor key={editorVersion} value={code} onChange={edit} language={lesson.language} theme="studio-dark" fontSize={16} onViewReady={(view) => { viewRef.current = view; }} className="studio-editor-codemirror" />
          </div>
          {typing ? <div className={styles.touchKeys}><TouchKeys getView={() => viewRef.current} language={lesson.language} /></div> : null}
          <div className={styles.actions}>
            <button type="button" className={styles.dark} disabled={busy !== ""} onClick={() => void act("run")}>{busy === "run" ? "Running…" : "Run"}</button>
            <button type="button" className={styles.primary} disabled={busy !== ""} onClick={() => void act("check")}>{busy === "check" ? "Checking…" : "Check answer"}</button>
            <button type="button" className={styles.plain} onClick={reset}>Start again</button>
          </div>
          <div className={styles.result} aria-live="polite">
            {justSolved ? <Fireworks className={styles.burst} colors={["#f0a391", "#e9edf7", "#86b0e4", "#7fcdb5", "#d996bb"]} /> : null}
            <Result outcome={outcome} what={challenge.kind === "word" ? "a real-life problem" : `exercise ${index + 1}`} name={name} />
            {outcome?.kind === "solved" ? (
              !isLast ? (
                <button type="button" className={`${styles.primary} ${styles.next}`} onClick={() => onOpen(index + 1)}>Next exercise</button>
              ) : nextLesson ? (
                <button type="button" className={`${styles.primary} ${styles.next}`} onClick={() => onOpenLesson(nextLesson)}>Next lesson: {nextLesson.title}</button>
              ) : (
                <button type="button" className={`${styles.primary} ${styles.next}`} onClick={onHome}>Back to your path</button>
              )
            ) : null}
          </div>
        </section>
      </div>
    </main>
  );
}

function describeOutcome(o: Outcome | null): string {
  if (!o) return "";
  if (o.kind === "error") return o.help.message;
  if (o.kind === "wrong") return `Printed:\n${o.output}\nExpected:\n${o.expected}${o.input ? `\nInput was:\n${o.input}` : ""}`;
  if (o.kind === "typed") return "The student printed the answer as fixed text instead of working it out.";
  if (o.kind === "ran") return `Printed:\n${o.output}`;
  return "";
}

function Result({ outcome, what, name }: { outcome: Outcome | null; what: string; name?: string }) {
  if (!outcome) return <p className={styles.muted}>Run your code to see what it prints.</p>;
  if (outcome.kind === "ran") {
    return (
      <>
        <h2>Your program printed</h2>
        <pre className={styles.out}>{outcome.output || "(nothing)"}</pre>
      </>
    );
  }
  if (outcome.kind === "failed") return <div className={styles.bad}><h2>That didn&apos;t work</h2><p>{outcome.message}</p></div>;
  if (outcome.kind === "typed") return <><h2>Right answer, one more step</h2><p>Now make the program work it out instead of printing it as fixed text.</p></>;
  if (outcome.kind === "error") {
    const { help } = outcome;
    return (
      <div className={styles.bad}>
        <h2>{help.line ? `Look at line ${help.line}` : "Your program stopped"}</h2>
        {help.tip ? <p>{help.tip}</p> : null}
        <pre className={styles.out}>{help.message}</pre>
      </div>
    );
  }
  if (outcome.kind === "wrong") {
    return (
      <div className={styles.bad}>
        <h2>{outcome.passedBefore ? "Works for the first input, not for this one" : "Not quite"}</h2>
        <div className={styles.compare}>
          {outcome.input ? <div><span className={styles.muted}>Input</span><pre className={styles.out}>{outcome.input.trimEnd()}</pre></div> : null}
          <div><span className={styles.muted}>Your program printed</span><pre className={styles.out}>{outcome.output || "(nothing)"}</pre></div>
          <div><span className={styles.muted}>It should print</span><pre className={styles.out}>{outcome.expected}</pre></div>
        </div>
      </div>
    );
  }
  const { award, progress, stamps } = outcome;
  const level = levelFor(progress.xp);
  if (!award.xp) return <><h2>Correct</h2><p>You had already solved this one.</p></>;
  return (
    <>
      <h2 className={styles.won}>{award.levelUp ? `You are now level ${level.level}, ${level.title}` : `Well done${name ? `, ${name}` : ""}`}</h2>
      <p>
        You solved {what} and earned {award.xp} XP.{award.goalReached ? " That reaches today's goal." : ""}
        {stamps.length ? ` New stamp: ${stamps.join(" and ")}.` : ""}
        {level.toNext ? ` ${level.toNext} XP to level ${level.level + 1}.` : ""}
      </p>
    </>
  );
}
