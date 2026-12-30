"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { SignInButton, SignUpButton, useUser } from "@clerk/nextjs";
import ThemeToggle from "@wiserfiles/ui/theme-toggle";
import CoursePanel, { type Course } from "@/components/course-panel";
import StudioAccount from "@/components/studio-account";
import NavMenu from "@/components/nav-menu";
import HomePath from "@/components/home-path";
import { StudioFooter } from "@/components/site-footer";
import { formatDue } from "@/lib/due";
import { currentLesson, LEARN_SECTIONS } from "@/lib/learn-curriculum";
import { nextSession } from "@/lib/course-notes";
import type { Session } from "@/lib/course-teaching";
import { levelFor, localDay } from "@/lib/learn-game";
import { orderFor, readOrder, USUAL_ORDER, writeOrder, type HomePart, type HomeUse } from "@/lib/home-order";
import { paperDone, PAPER_STOPS } from "@/lib/first-paper";
import type { LearnProgress } from "@/lib/learn-store";
import styles from "./studio-home.module.css";

export type DueWork = { id: number; courseId: number; courseCode: string; title: string; dueAt: string | null; state: string; solved: number; total: number; timeLimitMinutes: number | null };


/** Said under the greeting, so nobody wonders why the page has changed. */
const WHY_FIRST: Partial<Record<HomePart, string>> = {
  courses: "Your courses come first here, because you open them most.",
  projects: "Your projects come first here, because you use them most.",
};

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
  /** Id of the element to start at, such as the project just left. */
  landOn?: string;
  /** The projects section. */
  children: ReactNode;
};

export default function StudioHome({ isSignedIn, ready, isAdmin, show, onNewProject, onLearn, landOn, children }: Props) {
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

  // The part this person uses most comes first. The page opens in the order kept
  // here, and a new one waits for the next visit, so nothing moves while reading.
  const page = useRef<HTMLDivElement>(null);
  const [order, setOrder] = useState<HomePart[]>(USUAL_ORDER);
  const userId = user?.id;
  useLayoutEffect(() => {
    const saved = readOrder(localStorage);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only known in the browser
    if (saved) setOrder(saved.order);
    delete document.documentElement.dataset.homeFirst;
  }, []);
  useEffect(() => {
    if (!ready || (isSignedIn && !userId)) return;
    const saved = readOrder(localStorage);
    const mine = saved && saved.user === userId ? saved : null;
    if (!mine) {
      // Someone else used this browser before.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOrder(USUAL_ORDER);
      writeOrder(localStorage, null);
    }
    const day = localDay(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (!userId || mine?.day === day) return;
    let gone = false;
    let touched = false;
    const touch = () => { touched = true; };
    const moves = ["wheel", "touchstart", "pointerdown", "keydown"];
    moves.forEach((m) => window.addEventListener(m, touch, { passive: true }));
    fetch("/api/home-use", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<HomeUse>) : null))
      .then((use) => {
        if (!use || gone) return;
        const next = orderFor(use, mine?.order);
        writeOrder(localStorage, { user: userId, day, order: next });
        // The first time in this browser there was no order to open in.
        if (!mine && !touched && !page.current?.scrollTop) setOrder(next);
      })
      .catch(() => undefined);
    return () => { gone = true; moves.forEach((m) => window.removeEventListener(m, touch)); };
  }, [ready, isSignedIn, userId]);

  // Arriving at #courses or #projects, or back from a project: the lists above
  // are still loading and push it down, so stay on it until they settle or the reader moves.
  useEffect(() => {
    const home = page.current;
    const section = /^#(courses|projects)$/.exec(window.location.hash)?.[1];
    if (!home || !(landOn || section)) return;
    const land = () => {
      const exact = landOn ? document.getElementById(landOn) : null;
      if (exact) exact.scrollIntoView({ block: "center" });
      else if (section) document.getElementById(section)?.scrollIntoView();
    };
    const sizes = new ResizeObserver(land);
    const watchParts = () => { for (const part of home.children) sizes.observe(part); };
    // The strip under the picture only appears once classes have loaded.
    const parts = new MutationObserver(() => { watchParts(); land(); });
    const moves = ["wheel", "touchstart", "pointerdown", "keydown"];
    const stop = () => { sizes.disconnect(); parts.disconnect(); clearTimeout(timer); moves.forEach((m) => window.removeEventListener(m, stop)); };
    const timer = setTimeout(stop, 15_000);
    moves.forEach((m) => window.addEventListener(m, stop, { passive: true }));
    land();
    watchParts();
    parts.observe(home, { childList: true });
    if (landOn) document.getElementById(landOn)?.querySelector("button")?.focus({ preventScroll: true });
    return stop;
  }, [landOn]);

  const lessons = LEARN_SECTIONS.find((s) => s.language === language)?.lessons ?? [];
  const lesson = currentLesson(lessons, new Set(progress?.solved ?? []));
  // XP from the front page alone does not count as having started the lessons.
  const started = (progress?.solved ?? []).some((k) => !k.startsWith("paper:"));
  const paperOver = paperDone(progress?.solved ?? []) === PAPER_STOPS.length;
  const litToday = Boolean(progress?.todayXp);
  // Someone who teaches and has not used Learn sees their classes, not a streak.
  const teacher = taught.length > 0 && !progress?.xp;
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

  const practiceFirst = order[0] === "practice";
  // Someone already working through the lessons is not held up by the quick challenges.
  const goOn = show.learn && lesson && started && !paperOver && !teacher ? (
    <button type="button" className={styles.secondary} onClick={() => onLearn(true)}>Continue: {lesson.title}</button>
  ) : null;
  const why = isSignedIn && (!teacher || !message) ? WHY_FIRST[order[0]] : undefined;

  // The parts of the page. Each keeps its key, so moving one does not reload it.
  const greet = (
    <section key="greet" className={styles.greet} aria-label="Welcome">
      <div className={styles.wrap}>
        <div className={styles.say}>
          <div>
            <h1>{isSignedIn ? `${greeting}${name ? `, ${name}` : ""}` : "Learn to code. Write up what you find."}</h1>
            <p>{why || message || (isSignedIn && !teacher ? "Solve a challenge at each stop and watch your score grow." : "Python, C++ and LaTeX in one editor, with your courses beside it.")}</p>
          </div>
          {teacher ? (
            <a href={`/course/${(waiting[0] ?? taught[0]).id}`} className={styles.primary}>Open {(waiting[0] ?? taught[0]).code}</a>
          ) : practiceFirst ? goOn : null}
        </div>
      </div>
    </section>
  );
  // For someone who teaches it is only a picture, so it is left out unless it leads.
  const path = teacher && !practiceFirst ? null : (
    <div key="practice" className={styles.practice}>
      <HomePath
        isSignedIn={isSignedIn}
        name={name}
        progress={progress}
        onProgress={setProgress}
        lessons={lessons}
        scenery={teacher}
        onLearn={show.learn ? () => onLearn(true) : undefined}
        signUp={<SignUpButton mode="modal"><button type="button" className={`${styles.secondary} ${styles.small}`}>Create an account</button></SignUpButton>}
      >
        {practiceFirst ? null : (
          <div className={`${styles.head} ${styles.practiceHead}`}>
            <div><h2>Practice</h2>{message ? <p>{message}</p> : null}</div>
            {goOn}
          </div>
        )}
      </HomePath>
    </div>
  );
  const band = ready && !isSignedIn ? (
      <div key="band" className={styles.band}><div className={styles.wrap}>
        <p>A free account saves your projects, lets you join your class, and keeps your progress on every device.</p>
        <SignUpButton mode="modal"><button type="button" className={styles.bandButton}>Create an account</button></SignUpButton>
      </div></div>
    ) : classes.length || (teacher && waiting.length) ? (
      <div key="band" className={styles.band}><div className={styles.wrap}>
        {classes.slice(0, 2).map((c) => (
          <div key={c.id} className={styles.bandItem}>
            <p><strong>{c.live ? `${c.code} is on now.` : `${c.code} online class.`}</strong> {c.title}, {formatDue(c.start.toISOString())}</p>
            <a href={c.link} target="_blank" rel="noreferrer" className={styles.bandButton}>{c.live ? "Join the class" : "Open the link"}</a>
          </div>
        ))}
        {teacher ? waiting.slice(0, 3).map((c) => (
          <div key={c.id} className={styles.bandItem}>
            <p><strong>{c.code}.</strong> {[c.waiting_count ? `${c.waiting_count} waiting to join` : "", c.group_waiting ? `${c.group_waiting} waiting for a group` : ""].filter(Boolean).join(", ")}</p>
            <a href={`/course/${c.id}#${c.waiting_count ? "class" : "groups"}`} className={styles.bandButton}>Answer them</a>
          </div>
        )) : null}
      </div></div>
    ) : null;
  const week: ReactElement | null = progress && !teacher ? <div key="week" className={`${styles.wrap} ${styles.part}`}><Progress progress={progress} /></div> : null;
  const parts = {
    courses: <div key="courses" className={`${styles.wrap} ${styles.part} ${styles.coursesPart}`}><CoursePanel due={due} onCourses={(list) => setTaught(list.filter((c) => c.is_teacher))} /></div>,
    projects: <div key="projects" className={`${styles.wrap} ${styles.part}`}>{children}</div>,
  };
  const others = order.flatMap((p) => (p === "practice" ? [] : [parts[p]]));

  return (
    <div ref={page} className={`${styles.home} studio-scrollbar`}>
      <header className={styles.bar}>
        <div className={`${styles.wrap} ${styles.barRow}`}>
          <a href="/" className={styles.brand}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="" width={34} height={34} />Studio
          </a>
          <NavMenu className={styles.nav} label="Main">
            {show.learn ? <button type="button" onClick={() => onLearn(false)}>Learn</button> : null}
            <a href="#courses">Courses</a>
            <a href="#projects">Projects</a>
            {show.contests ? <a href="/contests">Contests</a> : null}
            {isSignedIn && !teacher ? <a href="/stamps">Stamps</a> : null}
            {isAdmin ? <a href="/dashboard">Dashboard</a> : null}
          </NavMenu>
          <div className={styles.end}><ThemeToggle />{ready && !isSignedIn ? <SignInButton mode="modal"><button type="button" className={`${styles.secondary} ${styles.small}`}>Sign in</button></SignInButton> : <StudioAccount />}</div>
        </div>
      </header>

      {practiceFirst
        ? [greet, path, band, others[0], week, others[1]]
        : [greet, band, ...order.flatMap<ReactElement | null>((p) => (p === "practice" ? [path, week] : [parts[p]]))]}
      <StudioFooter onHome learn={show.learn} contests={show.contests} stamps={isSignedIn && !teacher} />
    </div>
  );
}

function Progress({ progress }: { progress: LearnProgress }) {
  const level = levelFor(progress.xp);
  const pct = Math.min(100, Math.round((progress.todayXp / progress.goal) * 100));
  return (
    <section className={styles.section} aria-labelledby="progress-title">
      <div className={styles.head}>
        <h2 id="progress-title">Your progress</h2>
        <a href="/stamps" className={`${styles.secondary} ${styles.small}`}>Stamp book</a>
      </div>
      <div className={styles.weekRow}>
        <div>
          <strong>Today&apos;s goal</strong>
          <p>{progress.todayXp >= progress.goal ? `Reached, ${progress.todayXp} XP` : `${progress.todayXp} of ${progress.goal} XP`}</p>
          <div className={styles.meter} role="img" aria-label={`${pct} percent of today's goal`}><div style={{ width: `${pct}%` }} /></div>
        </div>
        <div>
          <strong>Level {level.level}, {level.title}</strong>
          <p>{level.toNext ? `${level.toNext} XP to level ${level.level + 1}` : "You reached the top level"}</p>
          <div className={styles.meter} role="img" aria-label={`${Math.round(level.progress * 100)} percent of this level`}><div style={{ width: `${Math.round(level.progress * 100)}%` }} /></div>
        </div>
      </div>
    </section>
  );
}
