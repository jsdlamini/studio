import { describe, expect, it } from "vitest";
import { CHALLENGE_SEED } from "./challenges";
import { contestPhase, practicePlace, problemSummary, problemTitle } from "./contest-text";

describe("contest words", () => {
  it("knows whether a contest is open", () => {
    const now = Date.parse("2026-12-29T15:00:00Z");
    expect(contestPhase(null, null, now)).toBe("live");
    expect(contestPhase("2026-12-29T15:01:00Z", null, now)).toBe("soon");
    expect(contestPhase("2026-12-29T14:00:00Z", "2026-12-29T16:00:00Z", now)).toBe("live");
    expect(contestPhase("2026-12-29T14:00:00Z", "2026-12-29T15:00:00Z", now)).toBe("over");
  });

  it("gives problems plain names", () => {
    expect(problemTitle("py-gen-leap-year-1")).toBe("Leap year");
    expect(problemTitle("cpp-gen-gcd-3")).toBe("Greatest common divisor");
    expect(problemTitle("py-word-count")).toBe("Word count");
  });

  it("gives every problem of a language its own name and file", () => {
    for (const language of ["python", "cpp"]) {
      const slugs = CHALLENGE_SEED.filter((c) => c.language === language).map((c) => c.slug);
      expect(new Set(slugs.map(problemTitle)).size).toBe(slugs.length);
      expect(new Set(slugs.map((s) => practicePlace(s, language).path)).size).toBe(slugs.length);
    }
  });

  it("shortens a statement to one plain line", () => {
    expect(problemSummary("Write a program that prints exactly:\n\n```\nHello, Studio!\n```\n\nNo input is given.")).toBe("Write a program that prints exactly: Hello, Studio! No input is given.");
    expect(problemSummary("Read **two integers**, and print `yes`.")).toBe("Read two integers, and print yes.");
    expect(problemSummary("one two three four", 9)).toBe("one two…");
  });
});
