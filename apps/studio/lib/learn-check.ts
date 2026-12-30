import type { LearnChallenge, LearnLesson } from "@/lib/learn-curriculum";

/** The inputs an exercise is checked with. */
export function challengeTests(challenge: LearnChallenge): { stdin: string; expected: string }[] {
  return challenge.tests ?? [{ stdin: "", expected: challenge.expectedOutput }];
}

/** Spaces at the end of a line can't be seen, so they never make an answer wrong. */
export function sameOutput(printed: string, expected: string): boolean {
  const clean = (s: string) => s.replace(/\r/g, "").replace(/[ \t]+$/gm, "").trim();
  return clean(printed) === clean(expected);
}

/** True when a program just prints the answer as fixed text instead of working
 *  it out. The Hello lessons ask for exactly that, so they never count. */
export function looksTypedIn(code: string, challenge: LearnChallenge, lesson: Pick<LearnLesson, "id" | "language">): boolean {
  if (lesson.id.endsWith("-hello") || challenge.tests) return false;
  const literal = String.raw`(?:"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?|True|False)`;
  if (lesson.language === "python") {
    const lines = code.split("\n").map((l) => l.replace(/#.*$/, "").trim()).filter(Boolean);
    const print = new RegExp(String.raw`^print\(\s*${literal}(?:\s*,\s*${literal})*\s*\)$`);
    return lines.length > 0 && lines.every((l) => print.test(l));
  }
  const body = /\bmain\s*\([^)]*\)\s*\{([\s\S]*)\}\s*$/.exec(code.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""))?.[1];
  if (!body) return false;
  const statements = body.split(";").map((l) => l.trim()).filter((l) => l && !/^return\b/.test(l) && !/^using\b/.test(l));
  const print = new RegExp(String.raw`^(?:std::)?cout(?:\s*<<\s*(?:${literal}|(?:std::)?endl))+$`);
  return statements.length > 0 && statements.every((l) => print.test(l));
}
