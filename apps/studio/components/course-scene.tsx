"use client";

import { createElement, useEffect, useRef, useState, type ReactNode } from "react";
import { Bird } from "@/components/drawings";
import type { Subject } from "@/lib/course-picture";
import { roadStops } from "@/lib/course-road";
import styles from "./course-scene.module.css";

// Shapes in the course's own colours: a strong, b middle, c pale, d deep, x accent,
// p paper. The ground is at y=118 and pictures run from about x=160 to x=850.
type Ink = "a" | "b" | "c" | "d" | "x" | "p";
const ink = (c: Ink) => `var(--${c})`;
const group = (...children: ReactNode[]) => createElement("g", null, ...children);
const solid = (d: string, c: Ink) => <path d={d} fill={ink(c)} />;
const line = (d: string, c: Ink, width = 5, cap: "round" | "butt" = "round") => <path d={d} fill="none" stroke={ink(c)} strokeWidth={width} strokeLinecap={cap} strokeLinejoin="round" />;
const box = (x: number, y: number, width: number, height: number, c: Ink, rx = 0) => <rect x={x} y={y} width={width} height={height} rx={rx} fill={ink(c)} />;
const dot = (x: number, y: number, r: number, c: Ink) => <circle cx={x} cy={y} r={r} fill={ink(c)} />;
const turned = (angle: string, child: ReactNode) => <g transform={`rotate(${angle})`}>{child}</g>;

const drum = (x: number, y: number, w: number, h: number, side: Ink, top: Ink, bands: number) => group(
  solid(`M${x} ${y}V${y + h}H${x + w}V${y}Z`, side),
  <ellipse cx={x + w / 2} cy={y} rx={w / 2} ry="11" fill={ink(top)} />,
  ...Array.from({ length: bands }, (_, i) => { const at = y + ((i + 1) * h) / (bands + 1); return line(`M${x} ${at}Q${x + w / 2} ${at + 18} ${x + w} ${at}`, "p", 4, "butt"); }),
);
const computer = (x: number, y: number, w: number, c: Ink) => group(
  box(x, y, w, w * 0.62, c, 4), box(x + 6, y + 6, w - 12, w * 0.62 - 12, "p", 2), box(x + w / 2 - 5, y + w * 0.62, 10, 8, "d"), box(x + w / 2 - 20, y + w * 0.62 + 8, 40, 6, "d"),
);

/** One object in a picture and the space it takes, so objects can change places. */
type Part = [left: number, right: number, art: ReactNode];
type Scene = { parts: Part[]; /** Lines between objects, for the first arrangement only. */ joins?: ReactNode };

const SCENES: Record<Subject, Scene> = {
  programming: { parts: [
    [160, 542, group(
      line("M196 14C170 14 186 58 162 62C186 66 170 112 196 112", "b", 14),
      box(226, 10, 250, 108, "a", 8), box(226, 10, 250, 20, "d", 8), box(226, 22, 250, 8, "d"), dot(240, 20, 4, "x"), dot(253, 20, 4, "c"), dot(266, 20, 4, "c"),
      line("M246 46H300M318 46H372", "p", 7), line("M270 62H340", "x", 7), line("M270 78H316M334 78H420", "c", 7), line("M294 94H372", "p", 7), line("M246 108H284", "c", 7),
      line("M506 14C532 14 516 58 540 62C516 66 532 112 506 112", "b", 14),
    )],
    // A function: values go in, one answer comes out.
    [588, 765, group(
      solid("M596 14H676L656 48H616Z", "b"), box(588, 48, 100, 58, "a", 6), box(604, 62, 68, 22, "d", 4), line("M614 73H630M640 73H662", "x"), box(596, 106, 16, 12, "d"), box(664, 106, 16, 12, "d"),
      dot(622, 2, 8, "x"), dot(648, -3, 8, "p"), box(688, 82, 46, 14, "b"), dot(754, 107, 11, "x"),
    )],
    [790, 872, group(box(790, 78, 40, 40, "b", 3), box(832, 78, 40, 40, "a", 3), box(811, 36, 40, 40, "x", 3))],
  ] },
  computing: {
    joins: line("M540 60H610V30H640M540 84H640M750 57H800V60", "b"),
    parts: [
      // 1011001, as switches.
      [172, 526, group(...[1, 0, 1, 1, 0, 0, 1].map((on, i) => group(
        box(172 + i * 52, 20, 42, 86, on ? "a" : "b", 21), dot(193 + i * 52, on ? 41 : 85, 15, on ? "x" : "c"),
        on ? line(`M${193 + i * 52} 74V90`, "p") : <circle cx={193 + i * 52} cy="44" r="8" fill="none" stroke="var(--p)" strokeWidth="5" />,
      )))],
      [634, 758, group(...[0, 1, 2, 3, 4].map((i) => box(646 + i * 24, 4, 9, 110, "d", 2)), box(634, 16, 124, 86, "a", 6), box(654, 34, 84, 50, "d", 4), line("M668 50H700M668 66H722", "x"))],
      [786, 846, group(dot(816, 46, 30, "x"), box(803, 76, 26, 14, "a", 2), box(806, 92, 20, 8, "d", 2), box(812, 100, 8, 18, "d"), line("M806 50L816 40L826 50", "p", 4))],
    ],
  },
  office: { parts: [
    [170, 256, group(solid("M170 14H236L256 34V118H170Z", "p"), solid("M236 14L256 34H236Z", "c"), line("M186 46H238M186 60H240M186 74H226", "b"), box(186, 86, 54, 20, "x"))],
    [284, 546, group(
      box(284, 6, 262, 112, "a", 6),
      ...[0, 1, 2, 3].flatMap((y) => [0, 1, 2, 3, 4].map((x) => box(292 + x * 50, y ? 32 + (y - 1) * 28 : 14, 46, y ? 24 : 14, !y ? "b" : x === 3 && y === 2 ? "x" : x ? "p" : "c", 1))),
      <rect x="440" y="58" width="50" height="28" fill="none" stroke="var(--d)" strokeWidth="4" />,
    )],
    [574, 696, group(box(574, 74, 26, 44, "b"), box(606, 48, 26, 70, "a"), box(638, 62, 26, 56, "b"), box(670, 22, 26, 96, "x"))],
    [724, 845, group(box(724, 46, 112, 72, "d", 5), solid("M728 50H832L780 92Z", "b"), dot(832, 46, 13, "x"))],
  ] },
  databases: {
    joins: line("M388 84H440M600 52H650", "d"),
    parts: [
      [170, 388, group(drum(170, 30, 120, 88, "a", "x", 2), drum(304, 62, 84, 56, "b", "c", 1))],
      [436, 600, group(box(436, 12, 164, 106, "p", 4), box(436, 12, 164, 24, "a", 4), line("M452 54H484M452 74H484M452 94H484", "x", 6), line("M504 54H584M504 74H564M504 94H576", "b", 6))],
      [650, 760, group(box(650, 28, 110, 90, "p", 4), box(650, 28, 110, 22, "d", 4), line("M666 66H686M666 86H686", "x", 6), line("M704 66H744M704 86H732", "b", 6))],
      [780, 832, group(<circle cx="806" cy="42" r="20" fill="none" stroke="var(--x)" strokeWidth="12" />, line("M806 62V112M806 88H824M806 106H820", "x", 10, "butt"))],
    ],
  },
  // Everything here is wired together, so it stays one piece.
  networks: { parts: [[170, 818, group(
    line("M230 60C300 0 380 0 452 40M452 40C520 -4 600 0 660 56M452 60C420 96 380 90 356 88M452 60C500 100 540 96 566 88M660 56C710 20 750 20 792 60", "b"),
    computer(170, 38, 106, "a"), line("M184 60H226M184 74H212", "x"), computer(320, 62, 68, "b"),
    box(424, 14, 58, 104, "d", 5), ...[0, 1, 2, 3].map((i) => group(box(432, 24 + i * 22, 42, 14, "a", 2), dot(441, 31 + i * 22, 3.5, "x"), line(`M452 ${31 + i * 22}H466`, "p", 3))),
    computer(534, 62, 68, "b"), computer(626, 38, 106, "a"), line("M644 62L658 74L680 54", "x", 6),
    box(772, 40, 46, 78, "d", 7), box(778, 48, 34, 54, "p", 2), dot(795, 110, 3.5, "x"), dot(340, 4, 8, "x"), dot(566, 6, 8, "x"),
  )]] },
  maths: { parts: [
    [160, 474, group(line("M160 96H470M210 4V118", "d", 4), line("M168 96C200 96 206 20 244 20S290 96 330 96S376 20 414 20S452 72 470 90", "a", 8), line("M244 20V96M414 20V96", "b", 3), dot(244, 20, 8, "x"), dot(414, 20, 8, "x"))],
    [500, 640, group(solid("M500 118V10L640 118Z", "a"), solid("M524 96V56L576 96Z", "c"), line("M500 34H510M500 54H510M500 74H510M500 94H510", "p", 3))],
    [680, 756, group(line("M716 14L684 116M716 14L752 116", "d", 8), line("M690 92A60 40 0 0 0 744 92", "b", 4), dot(716, 14, 10, "x"))],
    [781, 843, line("M836 26H786L814 66L786 108H838", "a", 10)],
  ] },
  statistics: { parts: [
    [160, 494, group(...[14, 26, 44, 68, 92, 104, 94, 70, 46, 28, 16].map((h, i) => box(160 + i * 30, 118 - h, 26, h, i === 5 ? "x" : i % 2 ? "a" : "b")), line("M160 100C230 96 260 6 323 6S420 96 492 100", "d"))],
    [528, 702, group(line("M530 14V112H700", "d", 4), line("M540 100L692 28", "x"), ...[[552, 88], [574, 96], [588, 70], [606, 80], [622, 54], [640, 64], [656, 38], [676, 44], [600, 58]].map(([x, y], i) => dot(x, y, 7, i % 3 ? "a" : "b")))],
    [734, 852, group(
      turned("-9 768 84", group(box(738, 54, 60, 60, "a", 9), dot(754, 70, 6, "p"), dot(782, 70, 6, "p"), dot(768, 84, 6, "x"), dot(754, 98, 6, "p"), dot(782, 98, 6, "p"))),
      box(810, 76, 42, 42, "b", 7), dot(822, 88, 4.5, "p"), dot(840, 106, 4.5, "p"),
    )],
  ] },
  web: { parts: [
    [166, 466, group(
      box(166, 6, 300, 112, "a", 7), dot(180, 17, 4, "x"), dot(193, 17, 4, "c"), box(212, 11, 236, 12, "d", 6), box(174, 30, 284, 88, "p"),
      box(186, 40, 150, 36, "x"), box(346, 40, 102, 36, "b"), line("M188 90H250M188 104H232", "b", 6), line("M272 90H334M272 104H316", "b", 6), line("M356 90H440M356 104H410", "b", 6),
    )],
    [500, 564, group(box(500, 14, 64, 104, "d", 9), box(506, 22, 52, 84, "p", 2), box(512, 28, 40, 26, "x"), line("M514 66H550M514 78H540", "b"), box(512, 90, 40, 10, "a", 2))],
    [580, 716, group(...(["a", "x", "b", "d"] as const).map((c, i) => turned(`${-30 + i * 20} 648 116`, box(630, 12, 36, 104, c, 5))), dot(648, 106, 5, "p"))],
    [766, 834, solid("M766 18V100L788 80L804 114L820 106L804 74H834Z", "d")],
  ] },
  research: { parts: [
    [162, 282, group(box(162, 96, 120, 22, "a", 3), box(172, 74, 104, 22, "x", 3), box(166, 52, 112, 22, "b", 3), line("M176 107H196M184 85H204M178 63H198", "p"))],
    [306, 478, group(solid("M392 28C368 8 334 8 306 16V110C334 102 368 104 392 118Z", "p"), solid("M392 28C416 8 450 8 478 16V110C450 102 416 104 392 118Z", "c"), line("M322 38C342 34 360 36 376 44M322 58C342 54 360 56 376 64M322 78C342 74 360 76 376 84", "b"), line("M408 96L426 74L442 82L462 48", "x", 6))],
    [520, 632, group(solid("M520 6H610L632 28V118H520Z", "p"), solid("M610 6L632 28H610Z", "b"), line("M538 34H596M538 48H610", "a", 6), line("M538 104V64M538 104H614", "d", 4), box(550, 82, 14, 20, "b"), box(570, 70, 14, 32, "x"), box(590, 58, 14, 44, "a"))],
    [683, 793, group(<circle cx="724" cy="50" r="36" fill="var(--c)" stroke="var(--a)" strokeWidth="10" />, line("M750 78L786 112", "d", 14), line("M706 44C710 34 718 30 728 32", "p"))],
    [812, 846, group(solid("M812 118L820 26L834 6L846 26V118Z", "x"), solid("M820 26L834 6L846 26Z", "p"))],
  ] },
};

/** The same objects in another order, spread over the same width. */
function arrange({ parts, joins }: Scene, arrangement: number): ReactNode {
  const turn = arrangement % Math.max(2, parts.length);
  if (!turn) return group(joins, ...parts.map(([, , art]) => art));
  const [left, right] = [parts[0][0], parts[parts.length - 1][1]];
  if (parts.length === 1) return <g transform={`translate(${left + right}) scale(-1 1)`}>{parts[0][2]}</g>;
  const gap = (right - left - parts.reduce((sum, [l, r]) => sum + r - l, 0)) / (parts.length - 1);
  const order = [...parts.slice(turn), ...parts.slice(0, turn)];
  return group(...order.map(([l, , art], i) => {
    const x = order.slice(0, i).reduce((sum, [a, b]) => sum + b - a + gap, left);
    return <g key={l} transform={`translate(${(x - l).toFixed(1)})`}>{art}</g>;
  }));
}

/** A course's picture, standing on a road that is the next five weeks. */
export default function CourseScene({ subject, arrangement, dueAt }: { subject: Subject; arrangement: number; dueAt: string[] }) {
  const road = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // The clock is only read once the list has loaded in the browser.
  const [now] = useState(() => new Date());
  useEffect(() => {
    if (!road.current) return;
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watch.observe(road.current);
    return () => watch.disconnect();
  }, []);
  const stops = width ? roadStops(dueAt, now, width) : [];
  return (
    <div className={styles.scene}>
      <svg viewBox="100 -12 780 130" preserveAspectRatio="xMinYMax slice" aria-hidden="true" className={styles.picture}>{arrange(SCENES[subject], arrangement)}</svg>
      <svg viewBox="-40 -54 80 56" aria-hidden="true" className={styles.bird}><Bird /></svg>
      <div ref={road} className={styles.road}>
        <span aria-hidden="true" className={styles.today}>Today</span>
        {stops.length ? <span className="sr-only">Work due in the next five weeks:</span> : null}
        {stops.map((stop) => (
          <span key={stop.x} className={styles.stop} style={{ left: stop.x }}>
            {Array.from({ length: stop.dots }, (_, i) => <span key={i} className={styles.dot} />)}
            <span className={styles.date}>{stop.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
