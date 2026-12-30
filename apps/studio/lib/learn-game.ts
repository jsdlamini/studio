// The rules behind levels, goals and streaks. Pure functions, no storage.
import type { LearnLevel } from "@/lib/learn-curriculum";

export const GOALS = [20, 30, 60] as const;
export const DEFAULT_GOAL = 30;
export const MAX_REST_DAYS = 2;

const TITLES = [
  "Newcomer", "Explorer", "Builder", "Problem solver", "Debugger",
  "Programmer", "Developer", "Engineer", "Architect", "Master",
];

/** Harder challenges earn more, and a bonus the most. */
export const CHALLENGE_XP: Record<LearnLevel, number> = { warmup: 10, practice: 15, stretch: 20, milestone: 30, bonus: 40 };
/** On top, once, for solving everything a milestone needs. */
export const MILESTONE_XP = 25;

/** XP needed to reach a level: 0, 100, 300, 600, 1000... Early levels come
 *  quickly, later ones take longer. */
function levelStart(level: number): number {
  return 50 * level * (level - 1);
}

export function levelFor(xp: number) {
  let level = 1;
  while (level < TITLES.length && xp >= levelStart(level + 1)) level += 1;
  const isTop = level === TITLES.length;
  const from = levelStart(level);
  const to = levelStart(level + 1);
  return {
    level,
    title: TITLES[level - 1],
    toNext: isTop ? 0 : to - xp,
    progress: isTop ? 1 : (xp - from) / (to - from),
  };
}

/** The calendar day (YYYY-MM-DD) where the student is. */
export function localDay(now: Date, timeZone: unknown): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  try {
    return format(typeof timeZone === "string" && timeZone ? timeZone : "Africa/Mbabane");
  } catch {
    return format("Africa/Mbabane");
  }
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Monday to Sunday of the week that contains the day. */
export function weekOf(day: string): string[] {
  const monday = addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export type Streak = { streak: number; restDays: number; lastActive: string | null };

/** Move a streak on after a solved exercise. A saved rest day covers each
 *  missed day; a new one is earned every seven days in a row. */
export function advanceStreak(s: Streak, today: string): Streak {
  if (!s.lastActive) return { ...s, streak: 1, lastActive: today };
  const gap = daysBetween(s.lastActive, today);
  // Same day, or the clock went back because the student changed time zone.
  if (gap <= 0) return s;
  const missed = gap - 1;
  if (missed > s.restDays) return { streak: 1, restDays: s.restDays, lastActive: today };
  const streak = s.streak + 1;
  const earned = streak % 7 === 0 ? 1 : 0;
  return { streak, restDays: Math.min(MAX_REST_DAYS, s.restDays - missed + earned), lastActive: today };
}

/** The streak to show now, before today's work: 0 once it can't be saved. */
export function currentStreak(s: Streak, today: string): number {
  if (!s.lastActive) return 0;
  return daysBetween(s.lastActive, today) - 1 > s.restDays ? 0 : s.streak;
}
