// How a milestone is written down, and how one topic becomes a Python lesson
// and a C++ lesson. The problems are shared; only the teaching differs.
import type { LearnChallenge, LearnLanguage, LearnLesson, LearnLevel, LearnQuiz } from "@/lib/learn-curriculum";

export type Teaching = {
  /** Short paragraphs, in Markdown. */
  teach: string[];
  /** A whole program the student can run and change. */
  example: string;
  /** Input for the example, when it reads any. */
  stdin?: string;
  quiz: LearnQuiz;
};

export type Problem = {
  /** Part of the saved progress: never change it once students have it. */
  id: string;
  /** Exercises kept from the first version keep their old number, so whoever
   *  solved them still has them: [Python, C++]. */
  old?: [number, number];
  title: string;
  prompt: string;
  /** What a program with no input prints. */
  prints?: string;
  /** [input, what it prints], at least two. */
  tests?: [string, string][];
  hint?: string;
  starter?: Record<LearnLanguage, string>;
};

export type Topic = {
  order: number;
  /** Lesson ids and titles: [Python, C++]. */
  ids: [string, string];
  titles: [string, string];
  hints: [string, string];
  parts: { title: string; python: Teaching; cpp: Teaching; levels?: [LearnLevel, LearnLevel]; problems: [Problem, Problem] }[];
  challenge: Problem;
  bonus: [Problem, Problem];
};

/** Code with its backslashes left alone. */
export const r = String.raw;

/** A whole C++ program around the lines of main. */
export function cppMain(body: string, headers: string[] = ["iostream"], before = ""): string {
  const lines = body.trim().split("\n").map((l) => (l ? `    ${l}` : l)).join("\n");
  return `${headers.map((h) => `#include <${h}>\n`).join("")}\n${before ? `${before.trim()}\n\n` : ""}int main() {\n${lines}\n    return 0;\n}\n`;
}

const STARTER: Record<LearnLanguage, string> = {
  python: "# Write your program here\n",
  cpp: cppMain("// Write your program here", ["iostream", "string"]),
};
const READS: Record<LearnLanguage, string> = {
  python: "# Read the input, then print the answer\n",
  cpp: cppMain("// Read the input, then print the answer", ["iostream", "string"]),
};

function toChallenge(p: Problem, side: 0 | 1, level: LearnLevel, part?: number): LearnChallenge {
  const language = side === 0 ? "python" : "cpp";
  return {
    id: p.old ? String(p.old[side]) : p.id,
    title: p.title,
    level,
    part,
    prompt: p.prompt,
    starter: p.starter?.[language] ?? (p.tests ? READS : STARTER)[language],
    expectedOutput: p.tests ? p.tests[0][1] : p.prints ?? "",
    tests: p.tests?.map(([stdin, expected]) => ({ stdin, expected })),
    hint: p.hint,
  };
}

export function toLesson(t: Topic, side: 0 | 1): LearnLesson {
  const language = side === 0 ? "python" : "cpp";
  return {
    id: t.ids[side],
    language,
    order: t.order,
    title: t.titles[side],
    hint: t.hints[side],
    example: t.parts[0][language].example,
    parts: t.parts.map((p) => ({ title: p.title, explanation: p[language].teach.join("\n\n"), example: p[language].example, stdin: p[language].stdin, quiz: p[language].quiz })),
    challenges: [
      ...t.parts.flatMap((p, i) => {
        const levels = p.levels ?? (i === t.parts.length - 1 ? ["stretch", "stretch"] : ["warmup", "practice"]);
        return p.problems.map((x, k) => toChallenge(x, side, levels[k], i));
      }),
      toChallenge(t.challenge, side, "milestone"),
      ...t.bonus.map((b) => toChallenge(b, side, "bonus")),
    ],
  };
}
