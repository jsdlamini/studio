"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import { Bird, Fireworks, LESSON_PICTURE, Pin, useCalm, type Picture } from "@/components/drawings";
import { PAPER_STOPS, PAPER_XP, paperDone, paperKey } from "@/lib/first-paper";
import { currentLesson, solvedIn, type LearnLesson } from "@/lib/learn-curriculum";
import type { LearnProgress } from "@/lib/learn-store";
import styles from "./home-path.module.css";

const HUES = [["#2c8078", "#1f625c"], ["#3f6fb0", "#2f568d"], ["#6d5aa6", "#544484"], ["#a94f79", "#863a5e"], ["#cb5450", "#a53d3b"], ["#d0664a", "#ab4e36"]] as const;
const STOP_PICTURES: Picture[] = ["say", "jar", "sign", "loop", "make", "rows"];
const RAIN = [4, 16, 19, 34, 42];
const GUEST_KEY = "wiserfiles-first-paper";

type Point = [number, number];
const STOPS_AT: Point[] = [[66, 270], [206, 158], [346, 284], [494, 172], [640, 290], [776, 184]];
const PLOT = RAIN.map((mm, i): Point => [932 + i * 52, 336 - mm * 2.6]);
const SMALL_AT: Point[] = [[60, 122], [179, 104], [298, 122]];
const W = 1216, TOP = 20, H = 410;

const curve = (a: Point, b: Point) => { const m = (a[0] + b[0]) / 2; return `C${m} ${a[1]} ${m} ${b[1]} ${b[0]} ${b[1]}`; };
const line = (points: Point[]) => `M${points[0].join(" ")}${points.slice(1).map((p, i) => curve(points[i], p)).join("")}`;
const pc = (n: number, of: number) => `${(n / of) * 100}%`;

const readGuest = (): string[] => {
  try { const v: unknown = JSON.parse(sessionStorage.getItem(GUEST_KEY) || "[]"); return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []; } catch { return []; }
};

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || "That didn't work. Check your connection and try again.");
  return data;
}

type Props = {
  /** Heading and buttons, above the path. */
  children: ReactNode;
  isSignedIn: boolean;
  name?: string;
  progress: LearnProgress | null;
  onProgress: (p: LearnProgress) => void;
  lessons: LearnLesson[];
  /** A lecturer sees the finished picture, with nothing to answer. */
  scenery: boolean;
  onLearn?: () => void;
  signUp: ReactNode;
};

/** The path across the front page: six quick challenges that draw the graph in
 *  a first paper, then the lessons that follow. */
export default function HomePath({ children, isSignedIn, name, progress, onProgress, lessons, scenery, onLearn, signUp }: Props) {
  const calm = useCalm();
  const [guest, setGuest] = useState<string[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [won, setWon] = useState<{ stop: number; xp: number; stamps: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    // What a guest solved in this tab is only known in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGuest(readGuest());
  }, []);
  // Someone who solved some as a guest and then signed in keeps them.
  const loaded = progress !== null;
  useEffect(() => {
    const keys = readGuest();
    if (!isSignedIn || !loaded || !keys.length) return;
    post("/api/learn/progress", { importSolved: keys, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
      .then((p) => { try { sessionStorage.removeItem(GUEST_KEY); } catch { /* storage blocked */ } onProgress(p); })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn, loaded]);

  const solved = new Set(isSignedIn ? progress?.solved ?? [] : guest);
  const done = scenery ? PAPER_STOPS.length : paperDone(solved);
  const onLessons = !scenery && done === PAPER_STOPS.length && won === null;

  const lesson = currentLesson(lessons, solved);
  const at = lesson ? lessons.indexOf(lesson) : lessons.length - 1;
  const from = Math.max(0, Math.min(lessons.length - 6, at - 2));
  const shownLessons = lessons.slice(from, from + 6);

  const now = onLessons ? (lesson ? at - from : 6) : done;
  const sel = scenery ? -1 : won ? won.stop : Math.min(chosen ?? now, 5);
  const stops = onLessons
    ? shownLessons.map((l) => ({ name: l.title.replace(/^Challenge: /, ""), picture: LESSON_PICTURE[l.id.replace(/^\w+-/, "")] ?? ("flag" as Picture) }))
    : PAPER_STOPS.map((s, i) => ({ name: s.name, picture: STOP_PICTURES[i] }));

  function look(i: number) {
    clearTimeout(timer.current);
    setWon(null);
    setPick(null);
    setChosen(i);
  }

  async function answer(i: number) {
    const stop = PAPER_STOPS[sel];
    const right = i === stop.answer;
    setPick(i);
    if (sel !== done) return;
    let xp = 0;
    let stamps: string[] = [];
    if (isSignedIn) {
      setBusy(true);
      try {
        const data = await post("/api/learn/paper", { stop: stop.id, choice: i, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
        if (data.right) { xp = data.award.xp; stamps = data.stamps; onProgress(data.progress); }
      } catch (e) {
        setPick(null);
        showToast(e instanceof Error ? e.message : "That didn't work. Try again.", "error");
        return;
      } finally {
        setBusy(false);
      }
    } else if (right) {
      const next = [...guest, paperKey(stop)];
      setGuest(next);
      try { sessionStorage.setItem(GUEST_KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
    }
    if (!right) return;
    setWon({ stop: sel, xp, stamps });
    if (!calm) timer.current = setTimeout(() => { setWon(null); setPick(null); setChosen(null); }, 4500);
  }

  // The bird hops from stop to stop. Its place is set directly, not by React.
  const bird = useRef<SVGGElement | null>(null);
  const perch = useRef(-1);
  const big = now;
  useEffect(() => {
    const top = (i: number): Point => (i < 0 || i > 5 ? [912, 6] : [STOPS_AT[i][0], STOPS_AT[i][1] - (i === big ? 46 : 33)]);
    const put = ([x, y]: Point, turn = 1) => bird.current?.setAttribute("transform", `translate(${x} ${y}) scale(${turn} 1)`);
    const goal = sel < 0 ? 6 : sel;
    if (perch.current < 0 || calm) { perch.current = goal; put(top(goal)); return; }
    let frame = 0;
    let start = 0;
    let a = perch.current;
    const turn = Math.sign(goal - a) || 1;
    const step = (t: number) => {
      if (a === goal) { put(top(goal)); return; }
      start ||= t;
      const u = Math.min(1, (t - start) / 460);
      const p = top(a), q = top(a + turn);
      put([p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u - 224 * u * (1 - u)], turn);
      if (u === 1) { a += turn; perch.current = a; start = 0; }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [sel, big, calm]);

  const end: Point = [932, PLOT[0][1]];
  const route = [...STOPS_AT, end];
  const points = done >= 4 ? 5 : done >= 2 ? 2 : 0;
  const finished = done === PAPER_STOPS.length;

  const button = (i: number, left: string, top: string, size: number, className = "") => (
    <button key={i} type="button" className={`${styles.stop} ${className}`} style={{ left, top, marginTop: -size / 2 } as CSSProperties} aria-pressed={i === sel} onClick={() => look(i)} disabled={scenery}>
      <Pin picture={stops[i].picture} size={size} color={HUES[i][0]} deep={HUES[i][1]} open={i <= now} chosen={i === sel} />
      <span>{stops[i].name}<span className="sr-only">{i < now ? ", finished" : i === now ? ", next" : ""}</span></span>
    </button>
  );
  const first = Math.max(0, Math.min(3, sel - 1));

  const paper = (
    <g>
      <rect x="878" y="18" width="330" height="378" fill="var(--ink)" opacity=".16" />
      <path d="M868 6H1166L1198 38V384H868Z" fill="var(--sheet)" /><path d="M1166 6L1198 38H1166Z" fill="#c4d0dc" />
      <path d="M914 94H1150M914 112H1160M914 130H1140M914 148H1080" stroke="#c4d0dc" strokeWidth="4" />
      <text x="1026" y="62" textAnchor="middle" fontSize="27" fontFamily="Times New Roman, Liberation Serif, serif" fill="#1c2b4a">Rain in One Week</text>
    </g>
  );
  const road = (
    <g fill="none" strokeWidth="15" strokeLinecap="round">
      <path d={line(route)} stroke="var(--ahead)" />
      {route.slice(1).map((p, i) => <path key={i} className={styles.fill} pathLength={1} d={line([route[i], p])} stroke={HUES[i][0]} strokeDasharray="1 1" style={{ strokeDashoffset: i < now ? 0 : 1, opacity: i < now ? 1 : 0 }} />).reverse()}
    </g>
  );

  const task = scenery || onLessons ? null : PAPER_STOPS[sel];
  const viewed = onLessons ? shownLessons[sel] : null;
  const answered = task ? sel < done : false;

  return (
    <section className={styles.hero} aria-label="Welcome">
      <div className={styles.wrap}>
        {children}
        <div className={styles.long}>
          <svg viewBox={`0 ${-TOP} ${W} ${H}`} aria-hidden="true" className={styles.scene}>
            <circle cx="806" cy="62" r="72" fill="var(--disc)" />
            <path d="M664 98h150a19 19 0 0 0 0-38h-14a34 34 0 0 0-64-10a27 27 0 0 0-46 10h-26a19 19 0 0 0 0 38zM56 70h112a14 14 0 0 0 0-28h-12a25 25 0 0 0-47-8a20 20 0 0 0-34 8h-19a14 14 0 0 0 0 28z" fill="var(--cloud)" />
            <path className={styles.stars} d="M250 62h.1M318 30h.1M372 92h.1M560 24h.1M610 96h.1M284 104h.1M410 40h.1M448 74h.1M22 150h.1M668 150h.1" fill="none" stroke="var(--star)" strokeWidth="6" strokeLinecap="round" />
            {/* Once the paper is done, the road runs on behind it. */}
            {onLessons ? <>{road}{paper}</> : <>{paper}{road}</>}
            <path d="M914 206V336H1162" fill="none" stroke="#1c2b4a" strokeWidth="2" />
            <path className={styles.fill} pathLength={1} d={`M${PLOT.map((p) => p.join(" ")).join("L")}`} fill="none" stroke="#3f6fb0" strokeWidth="5" strokeLinejoin="round" strokeDasharray="1 1" style={{ strokeDashoffset: finished ? 0 : 1, opacity: finished ? 1 : 0 }} />
            {PLOT.map(([x, y], i) => <circle key={x} className={styles.point} cx={x} cy={y} r="8" fill="#c04a5c" style={{ opacity: i < points ? 1 : 0, transform: i < points ? "none" : "translateY(-60px)", transitionDelay: `${i * 0.13}s` }} />)}
            <text x="1038" y="364" textAnchor="middle" fontSize="17" fontFamily="Times New Roman, Liberation Serif, serif" fill="#1c2b4a">{finished ? "Figure 1. Total rain, in millimetres" : "Figure 1"}</text>
          </svg>
          {stops.map((_, i) => button(i, pc(STOPS_AT[i][0], W), pc(STOPS_AT[i][1] + TOP, H), i === now ? 92 : 66))}
          <svg viewBox={`0 ${-TOP} ${W} ${H}`} aria-hidden="true" className={styles.over}><g ref={bird} transform="translate(-200 0)"><Bird /></g></svg>
          {won ? <Fireworks key={won.stop} className={styles.burst} style={{ left: pc(STOPS_AT[won.stop][0], W), top: pc(STOPS_AT[won.stop][1] - 66, H) }} /> : null}
        </div>
        {sel >= 0 ? (
          <div className={styles.short}>
            <svg viewBox="0 0 358 196" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0 122H60C120 122 120 104 179 104S240 122 298 122H358" fill="none" stroke="var(--ahead)" strokeWidth="13" />
              {[0, 1].map((k) => (first + k < now ? <path key={k} d={line([SMALL_AT[k], SMALL_AT[k + 1]])} fill="none" stroke={HUES[first + k][0]} strokeWidth="13" /> : null))}
            </svg>
            {[0, 1, 2].map((k) => button(first + k, pc(SMALL_AT[k][0], 358), `${SMALL_AT[k][1]}px`, first + k === sel ? 78 : 60))}
            <svg viewBox="-40 -54 80 56" aria-hidden="true" className={styles.smallBird} style={{ left: pc(SMALL_AT[sel - first][0], 358), top: SMALL_AT[sel - first][1] - 94 }}><Bird /></svg>
            {won ? <Fireworks key={won.stop} className={styles.burst} style={{ left: pc(SMALL_AT[sel - first][0], 358), top: 60 }} /> : null}
          </div>
        ) : null}

        {task ? (
          <div className={styles.bench}>
            <div className={styles.program}>
              <pre>{task.code.map((l, i) => <span key={i} className={l[0] === "+" ? styles.added : undefined}>{l.slice(1)}{"\n"}</span>)}</pre>
              <p><span>Prints</span> {answered ? task.prints : "Answer first, then see"}</p>
            </div>
            <div className={styles.ask} aria-live="polite">
              {won ? (
                <div className={styles.won}>
                  <h2>Well done{name ? `, ${name}` : ""}</h2>
                  <p>{PAPER_STOPS[won.stop].learnt}{won.xp ? ` ${won.xp} XP earned.` : isSignedIn ? "" : ` With an account this earns ${PAPER_XP} XP.`}{won.stamps.length ? ` New stamp: ${won.stamps.join(" and ")}.` : ""}{won.stop === 5 ? " Your paper has its graph." : ""}</p>
                  <button type="button" className={styles.solid} onClick={() => { clearTimeout(timer.current); setWon(null); setPick(null); setChosen(null); }}>
                    {won.stop < 5 ? `Next challenge: ${PAPER_STOPS[won.stop + 1].name.toLowerCase()}` : "Go on to the lessons"}
                  </button>
                </div>
              ) : (
                <div>
                  <h2>{task.name}</h2>
                  <p>{task.ask}</p>
                  <div className={styles.options}>
                    {task.options.map((o, i) => (
                      <button key={o} type="button" disabled={busy} aria-pressed={pick === i} className={answered && i === task.answer ? styles.right : pick === i ? styles.picked : undefined} onClick={() => void answer(i)}>{o}</button>
                    ))}
                  </div>
                  <p className={styles.note}>
                    {pick !== null && pick !== task.answer && !busy ? task.nudge : answered ? "Solved." : pick === task.answer && !busy ? "Right. It counts once you reach this stop." : sel > done ? `Looking ahead. Your challenge now is ${PAPER_STOPS[done].name.toLowerCase()}.` : ""}
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : viewed ? (
          <div className={styles.bench}>
            <div className={styles.program}><pre>{viewed.example.trimEnd()}</pre></div>
            <div className={styles.ask}>
              <div>
                <h2>{viewed.title}</h2>
                <p>{(() => { const n = solvedIn(viewed, solved); const all = viewed.challenges.length; return n === all ? `Finished. All ${all} exercises solved.` : n ? `${n} of ${all} exercises solved.` : `${all} exercises, from small to real-life.`; })()}</p>
                {onLearn && viewed === lesson ? <button type="button" className={styles.solid} onClick={onLearn}>{solvedIn(viewed, solved) ? "Continue" : "Start this lesson"}</button> : lesson ? <p className={styles.note}>Your lesson now is {lesson.title}.</p> : null}
                {!isSignedIn ? <div className={styles.account}><p>Create a free account to keep what you have solved.</p>{signUp}</div> : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
