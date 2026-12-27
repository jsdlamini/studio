"use client";

import { useSyncExternalStore, type CSSProperties } from "react";
import type { CourseLook } from "@/lib/course-look";
import type { StampId } from "@/lib/stamps";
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

/** The bird that walks the path. Its feet are at 0,0. */
export function Bird({ body = "#cf5548", wing = "#8f3345", cap = true }: { body?: string; wing?: string; cap?: boolean }) {
  return (
    <g>
      <path d="M-2 -6V0M6 -6V0" stroke="var(--leg)" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M-15 -17L-38 -23L-34 -10L-12 -7Z" fill={wing} />
      <path d="M-20 -15C-20 -29 -8 -36 4 -34C7 -45 23 -46 26 -34C28 -14 13 -4 0 -4C-10 -4 -18 -7 -20 -15Z" fill={body} />
      <path d="M2 -5C14 -6 25 -15 26 -30C17 -26 5 -17 2 -5Z" fill="#f3d3ca" />
      <path d="M-13 -25C-2 -30 9 -25 9 -15C-1 -9 -12 -12 -13 -25Z" fill={wing} />
      <path d="M25 -38L37 -32L25 -29Z" fill="var(--leg)" />
      <circle cx="18" cy="-36" r="2.3" fill={INK} />
      {cap ? <><path d="M4 -44L18 -51L32 -45L18 -39Z" fill="var(--leg)" /><path d="M7 -44V-34" stroke="var(--leg)" strokeWidth="2" /></> : null}
    </g>
  );
}

// Each picture: solid shapes, then thin lines cut into them, then thick lines.
const PICTURES = {
  say: ["M17 20h30v19H33l-8 8v-8h-8z", "M23 26.5h18M23 32.5h11"],
  jar: ["M22 25h20v19a4 4 0 0 1-4 4H26a4 4 0 0 1-4-4zM20 17h24v6H20z", "M28 32l8 8M36 32l-8 8"],
  sums: ["", "", "M32 16v14M25 23h14M20 45h9M36 41h9M36 49h9"],
  read: ["M17 34h30v14H17zM28 14h8v8h6L32 32 22 22h6z", "M24 41h16"],
  sign: ["M30 14h4v36h-4zM18 18h22l6 5-6 5H18zM46 31H24l-6 5 6 5h22z", "M24 23h12M30 36h11"],
  loop: ["M49 15v14H35z", "", "M43 26a13.5 13.5 0 1 0 2 10"],
  rows: ["M17 16h30v9H17zM17 28h30v9H17zM17 40h30v9H17z", "M22 20.5h.1M28 20.5h13M22 32.5h.1M28 32.5h9M22 44.5h.1M28 44.5h11"],
  pairs: ["M14 18h14v10H14zM36 18h14v10H36zM14 36h14v10H14zM36 36h14v10H36z", "", "M27 23h10M27 41h10"],
  make: ["M16 15h16l-4 9h-8zM15 26h34v15H15zM39 42h7v7h-7z", "M22 33.5h9M38 33.5h5"],
  blocks: ["M24 14h16v15H24zM15 32h16v15H15zM33 32h16v15H33z", ""],
  flag: ["M20 14h4v36h-4zM26 16h22l-6 8 6 8H26z", ""],
  camera: ["M14 21h24v22H14zM41 29l10-7v20l-10-7z", ""],
  notice: ["M16 27h9l17-11v32L25 37h-9zM20 39h7l3 10h-7z", ""],
  notes: ["M20 14h18l7 7v29H20z", "M26 28h13M26 35h13M26 42h8"],
  task: ["M17 15h30v34H17z", "M24 24h.1M30 24h11M24 32h.1M30 32h11M24 40h.1M30 40h7"],
  folder: ["M14 19h14l4 5h18v23H14z", "M21 34h22"],
  people: ["M23 30a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 46c0-16 22-16 22 0zM42 32a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM37 46h15c0-12-9-13-14-10 1 3 1 6-1 10z", ""],
} as const;
export type Picture = keyof typeof PICTURES;

export const LESSON_PICTURE: Record<string, Picture> = {
  hello: "say", vars: "jar", arithmetic: "sums", input: "read", if: "sign", for: "loop", while: "loop",
  lists: "rows", arrays: "rows", dicts: "pairs", maps: "pairs", functions: "make", classes: "blocks", fizzbuzz: "flag",
};

/** A round pin with a small picture. Pale until it is reached. */
export function Pin({ picture, size, color, deep, open = true, chosen = false }: { picture: Picture; size: number; color: string; deep: string; open?: boolean; chosen?: boolean }) {
  const [solid, thin, thick] = PICTURES[picture] as readonly [string, string, string?];
  const fill = open ? color : "var(--empty)";
  const light = open ? PAPER : "var(--ahead)";
  return (
    <svg className={styles.pin} viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      {chosen ? <circle cx="32" cy="32" r="37" fill="none" stroke="var(--ink)" strokeWidth="2.5" /> : null}
      <circle cx="32" cy="32" r="30" fill={fill} stroke={open ? deep : "var(--ahead)"} strokeWidth="3" />
      {open ? <path d="M54 14A28.5 28.5 0 1 1 12 53A32 32 0 0 0 54 14Z" fill={deep} /> : null}
      {solid ? <path d={solid} fill={light} /> : null}
      {thick ? <path d={thick} fill="none" stroke={light} strokeWidth="5" /> : null}
      {thin ? <path d={thin} fill="none" stroke={fill} strokeWidth="3" strokeLinecap="round" /> : null}
    </svg>
  );
}

const rays = (from: number, to: number, turn: number) =>
  Array.from({ length: 14 }, (_, i) => {
    const a = ((i + turn) / 14) * Math.PI * 2;
    const at = (r: number) => `${(Math.cos(a) * r).toFixed(1)} ${(Math.sin(a) * r).toFixed(1)}`;
    return `M${at(from)}L${at(to)}`;
  }).join("");
const LONG = rays(16, 78, 0);
const SHORT = rays(12, 52, 0.5);

/** Three small bursts, once. Nothing at all for people who prefer less movement. */
export function Fireworks({ className, style, colors = ["#cf5548", "#6b4a86", "#3f6fb0", "#2f7d70", "#a94f79"] }: { className?: string; style?: CSSProperties; colors?: string[] }) {
  if (useCalm()) return null;
  const ray = (d: string, stroke: string, delay: number, width: number) => <path className={styles.ray} pathLength={14} d={d} stroke={stroke} strokeWidth={width} style={{ animationDelay: `${delay}s` }} />;
  return (
    <svg aria-hidden="true" viewBox="-190 -110 380 220" className={`${styles.fireworks} ${className ?? ""}`} style={style}>
      <g fill="none" strokeLinecap="round">
        {ray(LONG, colors[0], 0, 4)}{ray(SHORT, colors[1], 0.12, 4)}
        <g transform="translate(-112 34) scale(.6)">{ray(LONG, colors[2], 0.45, 6)}</g>
        <g transform="translate(112 -14) scale(.72)">{ray(LONG, colors[3], 0.85, 6)}{ray(SHORT, colors[4], 0.95, 6)}</g>
      </g>
    </svg>
  );
}

const FLOCK = [["#6b4a86", "#4b3162"], ["#2f7d70", "#1f5a50"], ["#3f6fb0", "#2b4f82"], ["#d96f52", "#a04d38"], ["#a94f79", "#76334f"], ["#3a8a5e", "#286443"]];
const ROW = 10;

/** One bird on the wire for each person who has finished; outlines for the rest.
 *  The reader's own bird is red and wears the cap. */
export function BirdsOnWire({ size, done, mine }: { size: number; done: number; mine: boolean }) {
  const places = Math.min(size, ROW * 3);
  const shown = Math.min(done, places);
  const rows = Math.ceil(places / ROW);
  const width = rows > 1 ? ROW * 78 + 20 : Math.max(5, places) * 78 + 20;
  return (
    <svg viewBox={`0 0 ${width} ${rows * 92 + 8}`} role="img" aria-label={`${done} of ${size} in your group have finished`} className={styles.wire} style={{ maxWidth: width }}>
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
              const [body, wing] = FLOCK[n % FLOCK.length];
              return (
                <g key={i} transform={`translate(${x} ${top + sag + 1})`}>
                  {n < shown ? <g className={me ? styles.land : undefined}>{me ? <Bird /> : <Bird body={body} wing={wing} cap={false} />}</g>
                    : <path d="M-20 -15C-20 -29 -8 -36 4 -34C7 -45 23 -46 26 -34C28 -14 13 -4 0 -4C-10 -4 -18 -7 -20 -15Z" fill="none" stroke="var(--soft)" strokeWidth="2" strokeDasharray="4 5" />}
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
  "early-bird": { ground: "#e5dff0", art: <><circle cx="60" cy="96" r="34" fill="#f0a391" /><path d="M0 98H184V134H0Z" fill="#6d5aa6" /><g transform="translate(116 98) scale(1.25)"><Bird /></g></> },
  "second-try": { ground: "#d3e6de", art: <><path d="M36 92C36 40 84 30 104 56S96 100 78 88S86 48 148 62" fill="none" stroke="#2f7d5b" strokeWidth="11" strokeLinecap="round" /><path d="M140 42L166 64L138 82Z" fill="#c04a5c" /></> },
  "helping-hand": { ground: "#f0b7aa", art: <><path d="M22 34H104V78H54L38 92V78H22Z" fill="#3f6fb0" /><path d="M84 56H164V98H150V112L134 98H84Z" fill={INK} /><path d="M102 72H146M102 84H130" stroke={PAPER} strokeWidth="5" strokeLinecap="round" /></> },
  "full-wire": { ground: "#cbe1ec", art: <><path d="M8 88Q92 100 176 88" fill="none" stroke={INK} strokeWidth="3" />{[[38, 91, 0], [92, 94, 1], [146, 91, -1]].map(([x, y, c]) => <g key={x} transform={`translate(${x} ${y}) scale(.8)`}>{c < 0 ? <Bird cap={false} /> : <Bird body={FLOCK[c][0]} wing={FLOCK[c][1]} cap={false} />}</g>)}</> },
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
