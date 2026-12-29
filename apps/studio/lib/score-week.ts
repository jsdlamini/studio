// This week's score, from the challenges solved each day.
import { PAPER_XP } from "./first-paper";
import { localDay, weekOf } from "./learn-game";

export type Solve = { key: string; xp: number };
export type WeekDay = { day: string; xp: number; solves: Solve[] };

/** The front page stops teach the same topics as these lessons. */
const STOP_TOPICS: Record<string, string> = { print: "hello", variables: "vars", decisions: "if", loops: "for" };

/** "py-for:3", "cpp-for:0" and "paper:loops" are all about "for". */
export function lessonTopic(key: string): string {
  const [lesson, rest = ""] = key.split(":");
  return lesson === "paper" ? STOP_TOPICS[rest] ?? rest : lesson.slice(lesson.indexOf("-") + 1);
}

const COLORS = ["#2c8078", "#3f6fb0", "#6d5aa6", "#a94f79", "#c04a5c", "#b9523a"];
/** Names short enough for a block, in the order the topics are taught. A topic
 *  with another name in C++ shares its place, and so its colour. */
const TOPICS: Record<string, string>[] = [
  { hello: "print" }, { vars: "vars" }, { arithmetic: "sums" }, { input: "input" }, { if: "if" }, { for: "for" }, { while: "while" },
  { lists: "lists", arrays: "array" }, { dicts: "dicts", maps: "maps" }, { functions: "func" }, { classes: "class" }, { fizzbuzz: "fizz" },
];
const place = (topic: string) => TOPICS.findIndex((t) => topic in t);
export const topicLabel = (topic: string): string => TOPICS[place(topic)]?.[topic] ?? "more";
/** The same colour on the wire and in the score. */
export const topicColor = (topic: string): string => COLORS[Math.max(0, place(topic)) % COLORS.length];

/** What was solved on each of these days, by the clock where the student is. */
export function solvesByDay(rows: { key: string; xp: number; at: Date }[], days: string[], timeZone: unknown): Solve[][] {
  const byDay = new Map<string, Solve[]>(days.map((d) => [d, []]));
  for (const r of rows) byDay.get(localDay(r.at, timeZone))?.push({ key: r.key, xp: r.xp });
  return days.map((d) => byDay.get(d)!);
}

/** A guest's week: everything solved in this tab counts for today. */
export const guestWeek = (keys: string[], today: string): WeekDay[] =>
  weekOf(today).map((day) => {
    const solves = day === today ? keys.map((key) => ({ key, xp: PAPER_XP })) : [];
    return { day, solves, xp: solves.length * PAPER_XP };
  });
