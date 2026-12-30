// Every example, quiz answer and challenge is run for real, so no student meets
// a challenge that can't be solved or a quiz with the wrong answer.
// This repository is public, so the model answers are kept out of it. To check
// the challenges, set LEARN_ANSWERS to the folder with python.txt and cpp.txt.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TOPICS } from ".";
import { cppMain, toLesson, type Problem } from "./topic";
import { challengeTests, sameOutput } from "@/lib/learn-check";
import { bonusOf, coreOf } from "@/lib/learn-curriculum";

const dir = mkdtempSync(join(tmpdir(), "learn-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ANSWERS = process.env.LEARN_ANSWERS;
function solutions(file: string): Map<string, string> {
  if (!ANSWERS) return new Map();
  const text = readFileSync(join(ANSWERS, file), "utf8");
  return new Map(text.split(/^#@ /m).slice(1).map((s) => [s.slice(0, s.indexOf("\n")), s.slice(s.indexOf("\n") + 1)]));
}
// Model answers share one precompiled header, which saves most of the compiling.
const STD = '#include "std.h"\nusing namespace std;\n';
const solved = { python: solutions("python.txt"), cpp: solutions("cpp.txt") };

function run(command: string, args: string[], stdin = ""): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { timeout: 60_000 }, (error, stdout, stderr) => (error ? reject(new Error(`${error.message}\n${stderr}`)) : resolve(stdout)));
    child.stdin?.on("error", () => undefined); // a program may not read its input
    child.stdin?.end(stdin);
  });
}

let made = 0;
let header: Promise<string> | undefined;
/** Make a program ready to run, and give back a way to run it. */
async function prepare(language: "python" | "cpp", code: string) {
  const base = join(dir, `p${made++}`);
  if (language === "python") {
    writeFileSync(`${base}.py`, code);
    return (stdin?: string) => run("python3", [`${base}.py`], stdin);
  }
  writeFileSync(`${base}.cpp`, code);
  header ??= (writeFileSync(join(dir, "std.h"), "#include <bits/stdc++.h>\n"), run("g++", ["-std=c++17", "-O0", "-x", "c++-header", join(dir, "std.h")]));
  await header;
  await run("g++", ["-std=c++17", "-O0", "-o", base, `${base}.cpp`]);
  return (stdin?: string) => run(base, [], stdin);
}

/** Work through a list a few at a time. */
async function each<T>(items: T[], work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let x = queue.shift(); x; x = queue.shift()) await work(x); }));
}

describe.each(["python", "cpp"] as const)("%s lessons", (language) => {
  const side = language === "python" ? 0 : 1;
  const lessons = TOPICS.map((t) => toLesson(t, side));

  it.skipIf(!ANSWERS)("have every challenge solvable, and none solved by its starting code", async () => {
    const jobs = TOPICS.flatMap((t, i) => {
      const problems: Problem[] = [...t.parts.flatMap((p) => p.problems), t.challenge, ...t.bonus];
      return problems.map((p, k) => ({ name: `${t.ids[0].slice(3)}:${p.id}`, challenge: lessons[i].challenges[k] }));
    });
    await each(jobs, async ({ name, challenge }) => {
      const answer = solved[language].get(name);
      expect(answer, `${name} has a model answer`).toBeTruthy();
      const full = language === "python" ? answer! : STD + (/int main/.test(answer!) ? answer! : cppMain(answer!, []));
      const go = await prepare(language, full);
      for (const test of challengeTests(challenge)) {
        const output = await go(test.stdin);
        expect(sameOutput(output, test.expected), `${name} with ${JSON.stringify(test.stdin)} printed ${JSON.stringify(output)}, expected ${JSON.stringify(test.expected)}`).toBe(true);
      }
      const start = await prepare(language, challenge.starter).catch(() => null);
      if (!start) return; // it needs the student's code before it compiles
      let same = 0;
      for (const test of challengeTests(challenge)) same += sameOutput(await start(test.stdin).catch(() => ""), test.expected) ? 1 : 0;
      expect(same, `${name} is already solved by its starting code`).toBeLessThan(challengeTests(challenge).length);
    });
    expect(jobs.length).toBe(solved[language].size);
  }, 300_000);

  it("have examples that run and quizzes with the right answer", async () => {
    await each(lessons.flatMap((l) => l.parts.map((part) => ({ l, part }))), async ({ l, part }) => {
      const where = `${l.id}, ${part.title}`;
      expect((await (await prepare(language, part.example))(part.stdin)).trim(), where).not.toBe("");
      const { quiz } = part;
      expect(new Set(quiz.options).size, where).toBe(quiz.options.length);
      const output = (await (await prepare(language, language === "python" ? quiz.code : STD + cppMain(quiz.code, [])))(quiz.stdin)).replace(/\n$/, "");
      const lines = output.split("\n");
      const said = quiz.lines ? (/lines?$/.test(quiz.options[quiz.answer]) ? `${lines.length} lines` : lines.join(" ")) : output;
      expect(said, where).toBe(quiz.options[quiz.answer]);
    });
  }, 300_000);

  it("teach first, then get harder, and end with bonuses", () => {
    for (const lesson of lessons) {
      expect(lesson.parts).toHaveLength(3);
      expect(coreOf(lesson)).toHaveLength(7);
      expect(bonusOf(lesson)).toHaveLength(2);
      expect(new Set(lesson.challenges.map((c) => c.id)).size).toBe(9);
      // A named challenge must never look like an old numbered one.
      expect(lesson.challenges.some((c) => c.id === "milestone")).toBe(false);
      for (const c of lesson.challenges) expect(/^\d+$/.test(c.id) ? c.level !== "milestone" && Number(c.id) < 13 : /[a-z]/.test(c.id)).toBe(true);
    }
  });
});
