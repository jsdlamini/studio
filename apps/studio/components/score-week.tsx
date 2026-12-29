import { lessonTopic, topicColor, topicLabel } from "@/lib/score-week";
import type { LearnProgress } from "@/lib/learn-store";
import styles from "./home-path.module.css";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const X = 898, Y = 4, WIDE = 310, HIGH = 336;
const FLOOR = 296, TOP = 98, GAP = 2;
const colX = (i: number) => X + 17 + i * 40;

type Props = { week: LearnProgress["week"]; today: string; /** False until the score is known. */ loaded: boolean };

/** This week's score, in the front page scene's own units. Each block is what
 *  was solved on one topic that day, and its height is the XP it earned. */
export default function ScoreWeek({ week, today, loaded }: Props) {
  const score = week.reduce((n, d) => n + d.solves.reduce((m, s) => m + s.xp, 0), 0);
  const count = week.reduce((n, d) => n + d.solves.length, 0);
  const most = Math.max(60, ...week.map((d) => d.solves.reduce((n, s) => n + s.xp, 0)));
  const days = week.map((d) => {
    const blocks = new Map<string, { xp: number; n: number }>();
    for (const s of d.solves) {
      const topic = lessonTopic(s.key);
      const b = blocks.get(topic) ?? { xp: 0, n: 0 };
      blocks.set(topic, { xp: b.xp + s.xp, n: b.n + 1 });
    }
    return [...blocks];
  });
  const told = days.flatMap((blocks, i) => (blocks.length ? [`${LONG[i]}, ${blocks.map(([t, b]) => `${b.n} on ${topicLabel(t)}`).join(", ")}`] : []));
  return (
    <g role="img" aria-label={`Your score this week: ${score} XP. ${told.join(". ")}`} className={styles.score}>
      <rect className={styles.sheet} x={X} y={Y} width={WIDE} height={HIGH} rx="14" fill="var(--sheet)" />
      <text x={X + 18} y="34" fontSize="16" fontWeight="600">Your score this week</text>
      {loaded ? (
        <>
          <text x={X + 18} y="76" fontSize="38" fontWeight="700" letterSpacing="-1" className={styles.big}>{score} XP</text>
          <text x={X + WIDE - 18} y="75" fontSize="15" textAnchor="end">{count} solved</text>
        </>
      ) : null}
      {DAYS.map((d, i) => {
        const now = week[i]?.day === today;
        let y = FLOOR;
        return (
          <g key={d}>
            <rect x={colX(i)} y={TOP} width="36" height={FLOOR - TOP} rx="5" fill="#1c2b4a" opacity=".07" />
            {(days[i] ?? []).map(([topic, b]) => {
              const h = (b.xp / most) * (FLOOR - TOP);
              y -= h;
              return (
                <g key={topic} className={styles.block}>
                  <title>{`${topicLabel(topic)}: ${b.n} solved, ${b.xp} XP`}</title>
                  <rect x={colX(i)} y={y} width="36" height={Math.max(2, h - GAP)} rx={Math.min(5, h / 3)} fill={topicColor(topic)} />
                  {h >= 17 ? <text x={colX(i) + 18} y={y + (h - GAP) / 2 + 4} fontSize="12" fontWeight="600" textAnchor="middle" className={styles.onBlock}>{topicLabel(topic)}</text> : null}
                </g>
              );
            })}
            <text x={colX(i) + 18} y="315" fontSize="13" textAnchor="middle" fontWeight={now ? 700 : 400}>{d}</text>
            {now ? <rect x={colX(i) + 5} y="321" width="26" height="3" rx="1.5" fill="#c04a5c" /> : null}
          </g>
        );
      })}
    </g>
  );
}
