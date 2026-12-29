import { TOPICS } from "@/lib/learn";
import { toLesson } from "@/lib/learn/topic";

export type LearnLanguage = "python" | "cpp";

/** From easy to hard. A bonus is extra: a milestone is finished without it. */
export type LearnLevel = "warmup" | "practice" | "stretch" | "milestone" | "bonus";

export type LearnChallenge = {
  /** Names the challenge in saved progress, so it must never change. */
  id: string;
  title: string;
  level: LearnLevel;
  /** The part of the lesson that teaches it. */
  part?: number;
  prompt: string; // markdown
  starter: string; // skeleton code loaded into the editor
  expectedOutput: string; // what a correct answer prints
  /** Inputs to test with. Without these the program runs once with no input. */
  tests?: { stdin: string; expected: string }[];
  hint?: string;
};

export type LearnQuiz = {
  code: string;
  stdin?: string;
  options: string[];
  answer: number;
  why: string;
  /** The options describe the output instead of quoting it. */
  lines?: boolean;
};

export type LearnPart = {
  title: string;
  explanation: string; // markdown
  example: string; // a program the student can run and change
  stdin?: string;
  quiz: LearnQuiz;
};

export type LearnLesson = {
  id: string;
  language: LearnLanguage;
  order: number;
  title: string;
  hint: string; // nudge shown when a challenge has none of its own
  example: string;
  parts: LearnPart[];
  /** In order: the challenges of each part, the milestone challenge, the bonuses. */
  challenges: LearnChallenge[];
};

export type LearnSection = {
  language: LearnLanguage;
  title: string;
  lessons: LearnLesson[];
};

export const LEARN_SECTIONS: LearnSection[] = [
  { language: "python", title: "Python", lessons: TOPICS.map((t) => toLesson(t, 0)) },
  { language: "cpp", title: "C++", lessons: TOPICS.map((t) => toLesson(t, 1)) },
];

export const LEARN_LESSONS: LearnLesson[] = LEARN_SECTIONS.flatMap((s) => s.lessons);

export const challengeKey = (lesson: Pick<LearnLesson, "id">, challenge: Pick<LearnChallenge, "id">) => `${lesson.id}:${challenge.id}`;

/** Saved when a student finishes a milestone, for its award. No challenge may
 *  have the id "milestone". */
export const milestoneKey = (lesson: Pick<LearnLesson, "id">) => `${lesson.id}:milestone`;

/** What must be solved to finish a milestone. */
export const coreOf = (lesson: LearnLesson) => lesson.challenges.filter((c) => c.level !== "bonus");
export const bonusOf = (lesson: LearnLesson) => lesson.challenges.filter((c) => c.level === "bonus");

const count = (lesson: LearnLesson, challenges: LearnChallenge[], solved: Set<string>) =>
  challenges.filter((c) => solved.has(challengeKey(lesson, c))).length;

/** How many of the needed challenges are solved. Bonuses are counted apart. */
export const solvedIn = (lesson: LearnLesson, solved: Set<string>) => count(lesson, coreOf(lesson), solved);
export const bonusIn = (lesson: LearnLesson, solved: Set<string>) => count(lesson, bonusOf(lesson), solved);

/** The first version had 13 exercises in every lesson, numbered from 0. */
export const OLD_EXERCISES = 13;
const finishedOld = (lesson: LearnLesson, solved: Set<string>) =>
  Array.from({ length: OLD_EXERCISES }, (_, i) => solved.has(`${lesson.id}:${i}`)).every(Boolean);

/** Finished now, or finished before the challenges were made harder: nobody
 *  loses a milestone they had. */
export const isFinished = (lesson: LearnLesson, solved: Set<string>) =>
  solvedIn(lesson, solved) === coreOf(lesson).length || finishedOld(lesson, solved);

/** The next challenge to solve in a lesson, bonuses last. */
export const nextChallenge = (lesson: LearnLesson, solved: Set<string>) =>
  lesson.challenges.find((c) => !solved.has(challengeKey(lesson, c)));

/** The lesson to carry on with: the first unfinished one after the last one
 *  the student touched, so skipping ahead is respected. */
export function currentLesson(lessons: LearnLesson[], solved: Set<string>): LearnLesson | undefined {
  const touched = new Set([...solved].map((key) => key.slice(0, key.indexOf(":"))));
  const started = lessons.findLastIndex((l) => touched.has(l.id));
  const unfinished = (l: LearnLesson) => !isFinished(l, solved);
  return lessons.slice(Math.max(0, started)).find(unfinished) ?? lessons.find(unfinished);
}
