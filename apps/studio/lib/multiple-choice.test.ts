import { describe, expect, it } from "vitest";
import { choiceTitle, markPicks, readChoice, readPicks, writePicks } from "./multiple-choice";

describe("multiple choice rules", () => {
  it("keeps an answer as sorted positions, and ignores anything else", () => {
    expect(writePicks([2, 0])).toBe("0,2");
    expect(readPicks("2,0,2,x,-1, 1,999")).toEqual([0, 2]);
    expect(readPicks("")).toEqual([]);
  });
  it("marks one right answer", () => {
    expect(markPicks("1", [1])).toEqual({ passed: 1, total: 1 });
    expect(markPicks("0", [1])).toEqual({ passed: 0, total: 1 });
    // A made-up request that picks everything.
    expect(markPicks("0,1,2,3", [1])).toEqual({ passed: 0, total: 1 });
  });
  it("takes a right pick away for each wrong one", () => {
    expect(markPicks("0,2", [0, 2])).toEqual({ passed: 2, total: 2 });
    expect(markPicks("0", [0, 2])).toEqual({ passed: 1, total: 2 });
    expect(markPicks("0,1,2", [0, 2])).toEqual({ passed: 1, total: 2 });
    expect(markPicks("0,1,2,3", [0, 2])).toEqual({ passed: 0, total: 2 });
  });
  it("names a question by its first line", () => {
    expect(choiceTitle("```\nx = 1\n```\n")).toBe("x = 1");
    expect(choiceTitle("## What does `len(x)` give?\nmore")).toBe("What does len(x) give?");
    expect(choiceTitle("word ".repeat(30)).length).toBeLessThanOrEqual(48);
  });
  it("drops empty answers without moving the right one", () => {
    const o = (text: string, right = false) => ({ text, right });
    const q = { statement: "Q", points: 2 };
    expect(readChoice({ ...q, options: [o("a"), o(" "), o("b", true)] })).toEqual({ statement: "Q", options: ["a", "b"], right: [1], points: 2 });
    for (const [options, words] of [
      [[o("a", true)], /two answers/], [[o("a"), o("b")], /Tick the right/], [[o("a", true), o("b", true)], /at least one wrong/],
      [[o("a", true), o("a")], /same/], [[o("a"), o("b"), o("", true)], /empty/], [Array.from({ length: 9 }, (_, i) => o(`${i}`, !i)), /at most 8/],
    ] as const) expect(readChoice({ ...q, options })).toMatch(words);
    expect(readChoice({ ...q, points: 0, options: [o("a", true), o("b")] })).toMatch(/marks/);
    expect(readChoice({ ...q, statement: " ", options: [o("a", true), o("b")] })).toMatch(/question/);
  });
});
