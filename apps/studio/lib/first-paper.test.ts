import { describe, expect, it } from "vitest";
import { PAPER_STOPS, isPaperKey, paperDone, paperKey } from "./first-paper";
import { longestRun } from "./stamps";

describe("the front page challenges", () => {
  it("has one right answer among three for each stop", () => {
    for (const s of PAPER_STOPS) {
      expect(new Set(s.options).size).toBe(3);
      expect(s.options[s.answer]).toBeTruthy();
    }
  });
  it("counts from the first stop without a gap", () => {
    const key = (i: number) => paperKey(PAPER_STOPS[i]);
    expect(paperDone([])).toBe(0);
    expect(paperDone([key(0), key(1), "py-hello:0"])).toBe(2);
    expect(paperDone([key(0), key(2)])).toBe(1);
    expect(paperDone(PAPER_STOPS.map(paperKey))).toBe(6);
    expect(isPaperKey("paper:nope")).toBe(false);
  });
});

describe("days in a row", () => {
  it("finds the longest run, across months", () => {
    expect(longestRun([])).toBe(0);
    expect(longestRun(["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-03"])).toBe(3);
  });
});
