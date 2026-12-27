"use client";

import { useEffect, useState, type ReactNode } from "react";
import { SignInButton, SignUpButton, useUser } from "@clerk/nextjs";
import ThemeToggle from "@wiserfiles/ui/theme-toggle";
import CoursePanel, { type Course } from "@/components/course-panel";
import StudioAccount from "@/components/studio-account";
import HeroPicture from "@/components/hero-picture";
import { formatDue } from "@/lib/due";
import { currentLesson, LEARN_SECTIONS } from "@/lib/learn-curriculum";
import { nextSession } from "@/lib/course-notes";
import type { Session } from "@/lib/course-teaching";
import { levelFor } from "@/lib/learn-game";
import type { LearnProgress } from "@/lib/learn-store";
import styles from "./studio-home.module.css";

export type DueWork = { id: number; courseId: number; courseCode: string; title: string; dueAt: string | null; state: string; solved: number; total: number };

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const greetingAt = (hour: number) => (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

type Props = {
  isSignedIn: boolean;
  /** False until the sign-in state is known. */
  ready: boolean;
  isAdmin: boolean;
  show: { newProject: boolean; learn: boolean; contests: boolean };
  onNewProject: () => void;
  /** Open Learn; with resume, straight into the next exercise. */
  onLearn: (resume: boolean) => void;
  onContests: () => void;
  /** The projects section. */
  children: ReactNode;
};

export default function StudioHome({ isSignedIn, ready, isAdmin, show, onNewProject, onLearn, onContests, children }: Props) {
  const { user } = useUser();
  const [greeting, setGreeting] = useState("Welcome");
  const [progress, setProgress] = useState<LearnProgress | null>(null);
  const [due, setDue] = useState<DueWork[]>([]);
  const [classes, setClasses] = useState<{ id: number; title: string; link: string; code: string; start: Date; live: boolean }[]>([]);
  const [taught, setTaught] = useState<Course[]>([]);
  const [language, setLanguage] = useState("python");

  useEffect(() => {
    // The reader's clock and saved language are only known in the browser.
    /* eslint-disable react-hooks/set-state-in-effect */
    setGreeting(greetingAt(new Date().getHours()));
    try { if (localStorage.getItem("wiserfiles-learn-place") === "cpp") setLanguage("cpp"); } catch { /* storage blocked */ }
    /* eslint-enable react-hooks/set-state-in-effect */
    if (!isSignedIn) return;
    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
    fetch(`/api/learn/progress?tz=${zone}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setProgress(d); }).catch(() => undefined);
    fetch("/api/courses/assignments", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null)).then((d) => setDue(Array.isArray(d?.assignments) ? d.assignments : [])).catch(() => undefined);
    const loadClasses = () =>
      fetch("/api/courses/teaching", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => {
        const now = new Date();
        setClasses(((d?.sessions ?? []) as (Session & { courseCode: string })[])
          .flatMap((s) => { const next = nextSession(s, now); return next && next.start.getTime() - now.getTime() < 86_400_000 ? [{ id: s.id, title: s.title, link: s.link, code: s.courseCode, ...next }] : []; })
          .sort((a, b) => a.start.getTime() - b.start.getTime()));
      }).catch(() => undefined);
    void loadClasses();
    const timer = setInterval(() => { if (!document.hidden) void loadClasses(); }, 60_000);
    return () => clearInterval(timer);
  }, [isSignedIn]);

  const lessons = LEARN_SECTIONS.find((s) => s.language === language)?.lessons ?? [];
  const lesson = currentLesson(lessons, new Set(progress?.solved ?? []));
  const started = Boolean(progress?.xp);
  const litToday = Boolean(progress?.todayXp);
  // Someone who teaches and has not used Learn sees their classes, not a streak.
  const teacher = taught.length > 0 && !started;
  const waiting = taught.filter((c) => c.waiting_count > 0 || c.group_waiting > 0);
  const name = user?.firstName?.trim();

  let message = "";
  if (isSignedIn && teacher) message = waiting.length ? "Some students are waiting for your answer." : "";
  else if (isSignedIn && progress) {
    if (litToday) message = progress.streak > 1 ? `You have practised ${progress.streak} days in a row.` : "You have practised today. Come back tomorrow to start a streak.";
    else if (progress.streak > 1) message = `You have practised ${progress.streak} days in a row. Solve one exercise today to keep it going.`;
    else if (progress.streak) message = "You practised yesterday. Solve one exercise today to make it two days in a row.";
    else message = "Solve one exercise today to start a streak.";
  }

  return (
    <div className={`${styles.home} studio-scrollbar`}>
      <header className={styles.bar}>
        <div className={`${styles.wrap} ${styles.barRow}`}>
          <a href="/" className={styles.brand}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="" width={34} height={34} />Studio
          </a>
          <nav className={styles.nav} aria-label="Main">
            {show.learn ? <button type="button" onClick={() => onLearn(false)}>Learn</button> : null}
            <a href="#courses">Courses</a>
            <a href="#projects">Projects</a>
            {show.contests ? <button type="button" onClick={onContests}>Contests</button> : null}
            {isAdmin ? <a href="/dashboard">Dashboard</a> : null}
          </nav>
          <div className={styles.end}><ThemeToggle />{ready && !isSignedIn ? <SignInButton mode="modal"><button type="button" className={`${styles.secondary} ${styles.small}`}>Sign in</button></SignInButton> : <StudioAccount />}</div>
        </div>
      </header>

      <section className={styles.hero} aria-label="Welcome">
        <div className={`${styles.wrap} ${styles.heroRow}`}>
          <div className={styles.say}>
            <h1>{isSignedIn ? `${greeting}${name ? `, ${name}` : ""}` : "Learn to code. Write up what you find."}</h1>
            <p>{message || "Python, C++ and LaTeX in one editor, with your courses beside it."}</p>
            <div className={styles.cta}>
              {teacher ? (
                <a href={`/course/${(waiting[0] ?? taught[0]).id}`} className={styles.primary}>Open {(waiting[0] ?? taught[0]).code}</a>
              ) : show.learn && ready ? (
                <button type="button" className={styles.primary} onClick={() => onLearn(true)}>
                  {started ? (lesson ? `Continue: ${lesson.title}` : "Practise again") : "Start the first lesson"}
                </button>
              ) : null}
              {show.newProject ? <button type="button" className={styles.secondary} onClick={onNewProject}>New project</button> : null}
            </div>
          </div>
          <HeroPicture className={styles.picture} />
        </div>
      </section>
      <div className={styles.under}>
        <div className={styles.wrap}>
          {ready && !isSignedIn ? (
            <div className={styles.strip}>
              <p>A free account saves your projects, lets you join your class, and keeps your progress on every device.</p>
              <SignUpButton mode="modal"><button type="button" className={`${styles.secondary} ${styles.small}`}>Create an account</button></SignUpButton>
            </div>
          ) : classes.length || waiting.length || (progress && !teacher) || due.length ? (
            <div className={styles.strip}>
              {classes.slice(0, 2).map((c) => (
                <a key={c.id} href={c.link} target="_blank" rel="noreferrer" className={c.live ? styles.live : undefined}>{c.live ? `Join ${c.code} now` : `${c.code} online class`}
                  <span>{c.title}, {formatDue(c.start.toISOString())}</span>
                </a>
              ))}
              {teacher ? waiting.slice(0, 3).map((c) => (
                <a key={c.id} href={`/course/${c.id}#${c.waiting_count ? "class" : "groups"}`}>{c.code}
                  <span>{[c.waiting_count ? `${c.waiting_count} waiting to join` : "", c.group_waiting ? `${c.group_waiting} waiting for a group` : ""].filter(Boolean).join(", ")}</span>
                </a>
              )) : null}
              {progress && !teacher ? <Today progress={progress} /> : null}
              {due.slice(0, 2).map((a) => (
                <a key={a.id} href={`/course/${a.courseId}/assignment/${a.id}`}>{a.title}
                  <span>{a.courseCode}, {a.dueAt ? `${a.state === "late" ? "was due" : "due"} ${formatDue(a.dueAt)}` : "no deadline"}, {a.solved} of {a.total} done</span>
                </a>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className={styles.wrap}>
        <CoursePanel due={due} onCourses={(list) => setTaught(list.filter((c) => c.is_teacher))} />
        {children}
      </div>
    </div>
  );
}

function Today({ progress }: { progress: LearnProgress }) {
  const level = levelFor(progress.xp);
  const pct = Math.min(100, Math.round((progress.todayXp / progress.goal) * 100));
  const practised = progress.week.filter((d) => d.xp > 0).length;
  return (
    <>
      <div>
        <strong>Level {level.level}, {level.title}</strong>
        <span>{level.toNext ? `${level.toNext} XP to level ${level.level + 1}` : "You reached the top level"}</span>
      </div>
      <div className={styles.goal}>
        <strong>Today&apos;s goal</strong>
        <span>{progress.todayXp >= progress.goal ? `Reached, ${progress.todayXp} XP` : `${progress.todayXp} of ${progress.goal} XP`}</span>
        <div className={styles.meter} role="img" aria-label={`${pct} percent of today's goal`}><div style={{ width: `${pct}%` }} /></div>
      </div>
      <ul className={styles.week} aria-label={`${practised} of 7 days practised this week`}>
        {progress.week.map((d, i) => (
          <li key={d.day} className={d.day === progress.today ? styles.now : undefined}>
            <span className={d.xp ? styles.done : styles.day}>
              {d.xp ? <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M3.5 8.5l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
            </span>
            {DAYS[i]}<span className="sr-only">{d.xp ? ", practised" : ""}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
