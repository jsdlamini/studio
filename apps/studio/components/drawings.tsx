"use client";

import { useSyncExternalStore } from "react";
import type { CourseLook } from "@/lib/course-look";
import type { StampId } from "@/lib/stamps";
import beeEater from "./bee-eater.webp";
import FlyingBird from "./flying-bird";
import styles from "./drawings.module.css";

const INK = "#1c2b4a";
const PAPER = "#fbfcfb";

const watchMotion = (change: () => void) => {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
/** True when the reader's device asks for less movement. */
export const useCalm = () => useSyncExternalStore(watchMotion, () => window.matchMedia("(prefers-reduced-motion: reduce)").matches, () => true);

/** A bee-eater, sitting still, for use inside a drawing. Its feet are at 0,0
 *  and it is 70 wide and 29 high. The sheet holds three poses: ahead, towards
 *  the reader, and back over its shoulder. FlyingBird is the one that moves. */
export function Bird({ pose = 0 }: { pose?: 0 | 1 | 2 }) {
  return (
    <svg x="-44.6" y="-27.8" width="70" height="28.9" viewBox="0 0 300 124">
      <image href={beeEater.src} width="900" height="124" x={pose * -300} />
    </svg>
  );
}

/** The photographs are shared under a licence that asks for this line. */
export function BirdCredit({ className }: { className?: string }) {
  return (
    <p className={className}>
      Bird: <a href="https://commons.wikimedia.org/wiki/File:020a_European_bee-eater_flight_aerodynamics_Photo_by_Giles_Laurent.jpg" target="_blank" rel="noreferrer">photos by Giles Laurent</a>, cut out and edited,{" "}
      <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>
    </p>
  );
}

/** What each lesson teaches, as it looks in code. */
const WORDS: Record<string, string> = {
  hello: "print", vars: "x = 4", arithmetic: "a + b", input: "input", if: "if", for: "for", while: "while",
  lists: "[4, 12]", dicts: "{k: v}", functions: "def", classes: "class", fizzbuzz: "x % 3",
};
const CPP_WORDS: Record<string, string> = { hello: "cout", input: "cin", arrays: "{4, 12}", maps: "m[k]", functions: "f(x)" };
export function lessonWord(id: string): string {
  const [language, topic] = [id.slice(0, id.indexOf("-")), id.slice(id.indexOf("-") + 1)];
  return (language === "cpp" ? CPP_WORDS[topic] : undefined) ?? WORDS[topic] ?? "code";
}

// Each picture: solid shapes, then thin lines cut into them.
const PICTURES = {
  say: ["M17 20h30v19H33l-8 8v-8h-8z", "M23 26.5h18M23 32.5h11"],
  rows: ["M17 16h30v9H17zM17 28h30v9H17zM17 40h30v9H17z", "M22 20.5h.1M28 20.5h13M22 32.5h.1M28 32.5h9M22 44.5h.1M28 44.5h11"],
  camera: ["M14 21h24v22H14zM41 29l10-7v20l-10-7z", ""],
  notice: ["M16 27h9l17-11v32L25 37h-9zM20 39h7l3 10h-7z", ""],
  notes: ["M20 14h18l7 7v29H20z", "M26 28h13M26 35h13M26 42h8"],
  task: ["M17 15h30v34H17z", "M24 24h.1M30 24h11M24 32h.1M30 32h11M24 40h.1M30 40h7"],
  folder: ["M14 19h14l4 5h18v23H14z", "M21 34h22"],
  people: ["M23 30a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 46c0-16 22-16 22 0zM42 32a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM37 46h15c0-12-9-13-14-10 1 3 1 6-1 10z", ""],
} as const;
export type Picture = keyof typeof PICTURES;

/** A round pin with a small picture. */
export function Pin({ picture, size, color, deep }: { picture: Picture; size: number; color: string; deep: string }) {
  const [solid, thin] = PICTURES[picture];
  return (
    <svg className={styles.pin} viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <circle cx="32" cy="32" r="30" fill={color} stroke={deep} strokeWidth="3" />
      <path d="M54 14A28.5 28.5 0 1 1 12 53A32 32 0 0 0 54 14Z" fill={deep} />
      <path d={solid} fill={PAPER} />
      {thin ? <path d={thin} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" /> : null}
    </svg>
  );
}

/** A small card with a word of code on it. Filled once it is finished. */
export function WordCard({ word, color, state }: { word: string; color: string; state: "done" | "now" | "ahead" }) {
  return <span aria-hidden="true" className={`${styles.word} ${styles[state]}`} style={state === "done" ? { background: color, borderColor: color } : undefined}>{word}</span>;
}

/** For a right answer: the bird flies in, lands on a wire and looks round. */
export function WellDone({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`${styles.wellDone} ${className ?? ""}`}>
      <svg viewBox="0 0 220 18"><path className={styles.string} pathLength={1} d="M2 3Q110 17 218 3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></svg>
      <FlyingBird left="56%" top="92%" enter={[-1.6, -0.6]} />
    </span>
  );
}

const ROW = 10;

/** One bird on the wire for each person who has finished; faint ones for the rest.
 *  The reader's own bird is named and looks out at them. */
export function BirdsOnWire({ size, done, mine }: { size: number; done: number; mine: boolean }) {
  const places = Math.min(size, ROW * 3);
  const shown = Math.min(done, places);
  const rows = Math.ceil(places / ROW);
  const width = rows > 1 ? ROW * 78 + 20 : Math.max(5, places) * 78 + 20;
  return (
    <svg viewBox={`0 0 ${width} ${rows * 92 + 16}`} role="img" aria-label={`${done} of ${size} in your group have finished`} className={styles.wire} style={{ maxWidth: width }}>
      {Array.from({ length: rows }, (_, r) => {
        const top = r * 92 + 74;
        return (
          <g key={r}>
            <path d={`M0 ${top}Q${width / 2} ${top + 20} ${width} ${top}`} fill="none" stroke="var(--leg)" strokeWidth="2.5" />
            {Array.from({ length: Math.min(ROW, places - r * ROW) }, (_, i) => {
              const n = r * ROW + i;
              const x = 48 + i * 78;
              const sag = 10 * (1 - ((x - width / 2) / (width / 2)) ** 2);
              const me = mine && n === shown - 1;
              return (
                <g key={i} transform={`translate(${x} ${top + sag + 1})`}>
                  <g className={me ? styles.land : n < shown ? undefined : styles.absent}><Bird pose={me ? 1 : n < shown ? ([0, 2, 0, 1, 0, 0, 2] as const)[n % 7] : 0} /></g>
                  {me ? <text y="20" textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--leg)">You</text> : null}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/** The drawing at the head of a course. */
export function CourseArt({ look, className }: { look: CourseLook; className?: string }) {
  const { deep, shades } = look;
  const blush = "#f0b7aa";
  return (
    <svg viewBox="0 0 400 240" aria-hidden="true" className={className}>
      {look.art === "rings" ? (
        <g fill="none" strokeWidth="26"><circle cx="150" cy="110" r="88" stroke={blush} /><circle cx="250" cy="134" r="88" stroke={deep} /><path d="M150 22A88 88 0 0 1 232.5 79" stroke={blush} /></g>
      ) : look.art === "switches" ? (
        [1, 1, 0, 1, 0, 1].map((on, i) => <g key={i}><rect x={20 + i * 62} y="40" width="46" height="150" rx="23" fill={deep} /><circle cx={43 + i * 62} cy={on ? 66 : 164} r="19" fill={on ? blush : shades[4]} /></g>)
      ) : look.art === "cells" ? (
        [0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => <rect key={`${r}${c}`} x={20 + c * 92} y={24 + r * 46} width="84" height="38" fill={c === 1 && r ? blush : (c + r * 2) % 5 === 0 ? shades[4] : deep} />))
      ) : (
        [0, 1, 2, 3, 4].map((i) => <rect key={i} x={30 + i * 70} y={176 - i * 36} width="58" height={24 + i * 36} fill={i === 4 ? blush : i % 2 ? shades[4] : deep} />)
      )}
    </svg>
  );
}

const STAMP: Record<StampId, { ground: string; art: React.ReactNode }> = {
  "first-words": { ground: "#cbe1ec", art: <><path d="M34 30H150V88H88L66 108V88H34Z" fill="#2c8078" /><path d="M54 50H130M54 66H106" stroke={PAPER} strokeWidth="7" strokeLinecap="round" /></> },
  "first-paper": { ground: "#e5dff0", art: <><rect x="56" y="22" width="74" height="94" fill={INK} opacity=".2" /><rect x="50" y="16" width="74" height="94" fill={PAPER} /><path d="M62 32H112M62 44H112M62 56H100" stroke="#6d5aa6" strokeWidth="5" /><path d="M62 98L78 82L90 90L112 70" fill="none" stroke="#c04a5c" strokeWidth="5" /><path d="M146 24L158 30L132 94L122 100L121 88Z" fill="#d96f52" /></> },
  "full-week": { ground: "#f0b7aa", art: [34, 52, 28, 62, 44, 74, 56].map((h, i) => <rect key={i} x={26 + i * 20} y={104 - h} width="14" height={h} fill={i % 2 ? "#c04a5c" : "#6d5aa6"} />) },
  "early-bird": { ground: "#e5dff0", art: <><circle cx="60" cy="96" r="34" fill="#f0a391" /><path d="M0 98H184V134H0Z" fill="#6d5aa6" /><g transform="translate(118 99) scale(1.7)"><Bird /></g></> },
  "second-try": { ground: "#d3e6de", art: <><path d="M36 92C36 40 84 30 104 56S96 100 78 88S86 48 148 62" fill="none" stroke="#2f7d5b" strokeWidth="11" strokeLinecap="round" /><path d="M140 42L166 64L138 82Z" fill="#c04a5c" /></> },
  "helping-hand": { ground: "#f0b7aa", art: <><path d="M22 34H104V78H54L38 92V78H22Z" fill="#3f6fb0" /><path d="M84 56H164V98H150V112L134 98H84Z" fill={INK} /><path d="M102 72H146M102 84H130" stroke={PAPER} strokeWidth="5" strokeLinecap="round" /></> },
  "full-wire": { ground: "#cbe1ec", art: <><path d="M8 88Q92 100 176 88" fill="none" stroke={INK} strokeWidth="3" />{([[46, 92, 0], [102, 94, 2], [156, 90, 1]] as const).map(([x, y, pose]) => <g key={x} transform={`translate(${x} ${y}) scale(.84)`}><Bird pose={pose} /></g>)}</> },
  "bug-hunter": { ground: "#d3e6de", art: <><ellipse cx="80" cy="66" rx="24" ry="30" fill="#c04a5c" /><path d="M80 38V96M56 60L40 50M56 74L38 78M104 60L120 50M62 90L50 102M98 90L104 98" stroke={INK} strokeWidth="4" strokeLinecap="round" /><circle cx="80" cy="36" r="12" fill={INK} /><circle cx="88" cy="66" r="38" fill="none" stroke={INK} strokeWidth="6" /><path d="M116 93L150 118" stroke={INK} strokeWidth="10" strokeLinecap="round" /></> },
};

/** A postage stamp with a perforated edge. The page behind it is --page. */
export function StampArt({ id, earned }: { id: StampId; earned: boolean }) {
  const { ground, art } = STAMP[id];
  return (
    <svg viewBox="0 0 200 150" aria-hidden="true" className={`${styles.stamp} ${earned ? "" : styles.waiting}`}>
      <rect width="200" height="150" fill="#fff" />
      <svg x="8" y="8" width="184" height="134" viewBox="0 0 184 134"><rect width="184" height="134" fill={ground} />{art}</svg>
      <rect width="200" height="150" fill="none" stroke="var(--page)" strokeWidth="8" strokeLinecap="round" strokeDasharray="0.1 12.4" />
    </svg>
  );
}
