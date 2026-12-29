"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import { lessonWord, useCalm, WordCard } from "@/components/drawings";
import FlyingBird from "@/components/flying-bird";
import { PAPER_STOPS, PAPER_XP, paperDone, paperKey } from "@/lib/first-paper";
import { coreOf, currentLesson, isFinished, nextChallenge, solvedIn, type LearnLesson } from "@/lib/learn-curriculum";
import type { LearnProgress } from "@/lib/learn-store";
import styles from "./home-path.module.css";

const HUES = ["#2c8078", "#3f6fb0", "#6d5aa6", "#a94f79", "#c04a5c", "#b9523a"];
const STOP_WORDS = ["print", "x = 4", "if", "for", "def", "[4, 12]"];
const RAIN = [4, 16, 19, 34, 42];
const GUEST_KEY = "wiserfiles-first-paper";

const W = 1216, H = 344;
// The wire hangs from the left edge to the paper, a little lower in the middle.
const WIRE = 904;
const stopX = (i: number) => 76 + i * 148;
const wireY = (x: number) => 170 + 56 * (x / WIRE) * (1 - x / WIRE);
// On a phone the wire runs along the top row, turns, and comes back along the
// lower one, so all six stops are on the screen. Lengths are in this box.
const PW = 360, PH = 272;
const ROW_Y = [46, 178], TURN = 322, BEND = 173;
const BENT = `M6 ${ROW_Y[0]}H${TURN}C362 ${ROW_Y[0]} 362 ${ROW_Y[1]} ${TURN} ${ROW_Y[1]}H6`;
const BENT_LENGTH = 2 * (TURN - 6) + BEND;
const bentX = (i: number) => 58 + (i < 3 ? i : 5 - i) * 110;
const bentY = (i: number) => ROW_Y[i < 3 ? 0 : 1];
const bentAlong = (i: number) => (i < 3 ? bentX(i) - 6 : TURN - 6 + BEND + TURN - bentX(i)) / BENT_LENGTH;
const PLOT = RAIN.map((mm, i) => [974 + i * 49, 292 - mm * 2.4]);
/** What each stop writes in the paper. Loops and lists draw in the graph instead. */
const SENTENCES: [stop: number, text: string][] = [
  [0, "We measured the rain for one week."],
  [1, "Monday and Tuesday brought 16 mm."],
  [2, "The rain on Tuesday was heavy."],
  [4, "The whole week brought 42 mm."],
];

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

/** The front page practice: six quick challenges, hung on a wire, that write a
 *  first paper line by line, then the lessons that follow. */
export default function HomePath({ children, isSignedIn, name, progress, onProgress, lessons, scenery, onLearn, signUp }: Props) {
  const calm = useCalm();
  const [guest, setGuest] = useState<string[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [won, setWon] = useState<{ stop: number; xp: number; stamps: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const path = useRef<HTMLDivElement>(null);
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
    ? shownLessons.map((l) => ({ name: l.title.replace(/^Challenge: /, ""), word: lessonWord(l.id) }))
    : PAPER_STOPS.map((s, i) => ({ name: s.name, word: STOP_WORDS[i] }));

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

  const points = done >= 4 ? 5 : done >= 2 ? 2 : 0;
  const finished = done === PAPER_STOPS.length;
  const perch = Math.max(0, sel < 0 ? 5 : sel);

  const firstNumber = onLessons ? from + 1 : 1;
  const button = (i: number, left: string, top: string) => (
    <button key={i} type="button" className={styles.stop} style={{ left, top }} aria-pressed={i === sel} onClick={() => look(i)} disabled={scenery}>
      <span className={styles.card}><WordCard word={stops[i].word} color={HUES[i]} state={i < now ? "done" : i === now ? "now" : "ahead"} /></span>
      <span><span className={styles.number}>{firstNumber + i}</span>{stops[i].name}<span className="sr-only">{i < now ? ", finished" : i === now ? ", next" : ""}</span></span>
    </button>
  );

  const task = scenery || onLessons ? null : PAPER_STOPS[sel];
  const viewed = onLessons ? shownLessons[sel] : null;
  const answered = task ? sel < done : false;

  // Looking at another stop, the reader is told which one is theirs to solve.
  const due = onLessons ? now : done;
  const dueNumber = firstNumber + due;
  // In the lessons a stop is a milestone, and the challenge is the next one in it.
  const next = onLessons && lesson ? nextChallenge(lesson, solved) : undefined;
  const dueName = next?.title ?? stops[due]?.name;
  const dueStop = `${onLessons ? "milestone" : "challenge"} ${dueNumber}`;
  const dueText = next && lesson ? `challenge ${lesson.challenges.indexOf(next) + 1} of milestone ${dueNumber}` : dueStop;
  const mine = sel === due ? <p className={styles.mine}>Solve now: {dueText}{next ? `, ${next.title}` : ""}</p> : null;
  const goThere = dueName && sel !== due ? (
    <div className={styles.goThere}>
      <p>You are expected to solve {dueText}<strong>{dueName}</strong></p>
      <button type="button" onClick={() => { look(due); path.current?.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" }); }}>Go to {dueStop}</button>
    </div>
  ) : null;

  return (
    <section className={styles.hero} aria-label="Welcome">
      <div className={styles.wrap}>
        {children}
        <div ref={path}>
        <div className={styles.long}>
          <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true" className={styles.scene}>
            <g fill="none" strokeWidth="4">
              <path d={`M0 170Q${WIRE / 2} 198 ${WIRE} 170`} stroke="var(--ahead)" />
              <path className={styles.fill} pathLength={1} d={`M0 170Q${WIRE / 2} 198 ${WIRE} 170`} stroke="var(--ink)" strokeDasharray="1 1" style={{ strokeDashoffset: finished ? 0 : 1 - stopX(now) / WIRE }} />
            </g>
            <g className={styles.paper}>
              <rect x="898" y="4" width="310" height="336" fill="var(--sheet)" />
              <text x="1053" y="42" textAnchor="middle" fontSize="23">Rain in One Week</text>
              <text x="1053" y="62" textAnchor="middle" fontSize="14">{name || "Your name"}</text>
              {SENTENCES.map(([stop, text], i) => (
                <g key={stop} className={stop < done ? styles.written : undefined}>
                  <path d={`M926 ${88 + i * 20}h${[226, 238, 204, 214][i]}`} stroke="#d5dde5" strokeWidth="5" />
                  <text x="926" y={93 + i * 20} fontSize="15.5">{text}</text>
                </g>
              ))}
              <path d="M950 184V292H1186M944 244h6M944 196h6" fill="none" stroke="#1c2b4a" strokeWidth="1.5" />
              <g fontSize="12" textAnchor="end"><text x="940" y="296">0</text><text x="940" y="248">20</text><text x="940" y="200">40</text></g>
              <g fontSize="12" textAnchor="middle">{["Mon", "Tue", "Wed", "Thu", "Fri"].map((d, i) => <text key={d} x={PLOT[i][0]} y="307">{d}</text>)}</g>
              <path className={styles.fill} pathLength={1} d={`M${PLOT.map((p) => p.join(" ")).join("L")}`} fill="none" stroke="#3f6fb0" strokeWidth="2.5" strokeLinejoin="round" strokeDasharray="1 1" style={{ strokeDashoffset: finished ? 0 : 1, opacity: finished ? 1 : 0 }} />
              {PLOT.map(([x, y], i) => <circle key={x} className={styles.point} cx={x} cy={y} r="4.5" fill="#c04a5c" style={{ opacity: i < points ? 1 : 0, transform: i < points ? "none" : "scale(0)", transitionDelay: `${i * 0.13}s` }} />)}
              <text x="1053" y="328" textAnchor="middle" fontSize="14">Figure 1. Total rain in millimetres</text>
            </g>
          </svg>
          {stops.map((_, i) => button(i, pc(stopX(i), W), pc(wireY(stopX(i)), H)))}
          <FlyingBird className={styles.bird} left={pc(stopX(perch), W)} top={pc(wireY(stopX(perch)), H)} />
        </div>
        {sel >= 0 ? (
          <div className={styles.short}>
            <svg viewBox={`0 0 ${PW} ${PH}`} aria-hidden="true" className={styles.scene}>
              <g fill="none" strokeWidth="3" strokeLinecap="round">
                <path d={BENT} stroke="var(--ahead)" />
                <path className={styles.fill} pathLength={1} d={BENT} stroke="var(--ink)" strokeDasharray="1 1" style={{ strokeDashoffset: now > 5 ? 0 : 1 - bentAlong(now) }} />
              </g>
            </svg>
            {stops.map((_, i) => button(i, pc(bentX(i), PW), pc(bentY(i), PH)))}
            <FlyingBird className={styles.bird} left={pc(bentX(perch), PW)} top={pc(bentY(perch), PH)} />
          </div>
        ) : null}
        </div>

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
                  {mine}
                  <h2>{task.name}</h2>
                  <p>{task.ask}</p>
                  <div className={styles.options}>
                    {task.options.map((o, i) => (
                      <button key={o} type="button" disabled={busy} aria-pressed={pick === i} className={answered && i === task.answer ? styles.right : pick === i ? styles.picked : undefined} onClick={() => void answer(i)}>{o}</button>
                    ))}
                  </div>
                  <p className={styles.note}>
                    {pick !== null && pick !== task.answer && !busy ? task.nudge : answered ? "Solved." : pick === task.answer && !busy ? "Right. It counts once you reach this stop." : ""}
                  </p>
                  {goThere}
                </div>
              )}
            </div>
          </div>
        ) : viewed ? (
          <div className={styles.bench}>
            <div className={styles.program}><pre>{viewed.example.trimEnd()}</pre></div>
            <div className={styles.ask}>
              <div>
                {mine}
                <h2>{viewed.title}</h2>
                <p>{(() => { const n = solvedIn(viewed, solved); const all = coreOf(viewed).length; return isFinished(viewed, solved) ? "Milestone finished." : n ? `${n} of ${all} challenges solved.` : `Three short lessons and ${all} challenges, from small to real-life.`; })()}</p>
                {onLearn && viewed === lesson ? <button type="button" className={styles.solid} onClick={onLearn}>{solvedIn(viewed, solved) ? "Continue" : "Start this lesson"}</button> : goThere}
                {!isSignedIn ? <div className={styles.account}><p>Create a free account to keep what you have solved.</p>{signUp}</div> : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
