import { describe, expect, it } from "vitest";
import { generateChallenges } from "./challenge-generator";
import { challengeTests, looksTypedIn, sameOutput } from "./learn-check";
import { LEARN_LESSONS } from "./learn-curriculum";

const drill = { id: "x", title: "", level: "warmup" as const, prompt: "", starter: "", expectedOutput: "15" };
const py = { id: "py-arithmetic", language: "python" as const };
const cpp = { id: "cpp-arithmetic", language: "cpp" as const };

describe("looksTypedIn", () => {
  it("spots an answer typed straight into print", () => {
    expect(looksTypedIn("# answer\nprint(15)\n", drill, py)).toBe(true);
    expect(looksTypedIn("#include <iostream>\nint main() {\n  std::cout << 15 << std::endl;\n  return 0;\n}\n", drill, cpp)).toBe(true);
  });
  it("accepts real working", () => {
    expect(looksTypedIn("print(10 + 5)", drill, py)).toBe(false);
    expect(looksTypedIn("a = 15\nprint(a)", drill, py)).toBe(false);
    expect(looksTypedIn("#include <iostream>\nint main() { std::cout << 10 + 5; }", drill, cpp)).toBe(false);
  });
  it("allows fixed text in the Hello lessons", () => {
    expect(looksTypedIn('print("Hello")', drill, { id: "py-hello", language: "python" })).toBe(false);
  });
});

describe("lesson content", () => {
  it("gives every lesson a hint, and tests later challenges with two or more inputs", () => {
    for (const lesson of LEARN_LESSONS) {
      expect(lesson.hint.length).toBeGreaterThan(10);
      if (lesson.order < 4) continue; // before students know how to read input
      for (const c of lesson.challenges) if (c.level !== "warmup" || c.tests) expect(challengeTests(c).length, `${lesson.id}: ${c.title}`).toBeGreaterThan(1);
    }
  });
  it("forgives only space that nobody can see", () => {
    expect(sameOutput("1 2 \r\n3 \n\n", "1 2\n3")).toBe(true);
    expect(sameOutput("1  2\n3", "1 2\n3")).toBe(false);
    expect(sameOutput("a\n\nb", "a\nb")).toBe(false);
  });
});

describe("generated challenges", () => {
  const all = generateChallenges();
  it("are all different problems", () => {
    expect(new Set(all.map((c) => `${c.language}:${c.statement_md}`)).size).toBe(all.length);
  });
  it("have at least two hidden tests and leave the work to the student", () => {
    for (const c of all) {
      expect((c.hidden_tests as unknown[]).length).toBeGreaterThan(1);
      expect(c.starter_code).toContain("write your solution here");
      expect(c.starter_code).not.toMatch(/print\(|cout/);
    }
  });
});
