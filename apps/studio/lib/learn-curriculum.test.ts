import { describe, expect, it } from "vitest";
import { bonusIn, challengeKey, coreOf, currentLesson, isFinished, LEARN_SECTIONS, nextChallenge, solvedIn } from "./learn-curriculum";

const lessons = LEARN_SECTIONS[0].lessons;
const old = (id: string, n = 13) => Array.from({ length: n }, (_, i) => `${id}:${i}`);

describe("progress through the milestones", () => {
  it("finishes a milestone without its bonuses", () => {
    const solved = new Set(coreOf(lessons[0]).map((c) => challengeKey(lessons[0], c)));
    expect(isFinished(lessons[0], solved)).toBe(true);
    expect(bonusIn(lessons[0], solved)).toBe(0);
    expect(currentLesson(lessons, solved)).toBe(lessons[1]);
    expect(nextChallenge(lessons[0], solved)?.level).toBe("bonus");
  });

  it("keeps milestones finished before the challenges changed", () => {
    const solved = new Set([...old("py-hello"), ...old("py-vars")]);
    expect(isFinished(lessons[1], solved)).toBe(true);
    expect(currentLesson(lessons, solved)?.id).toBe("py-arithmetic");
  });

  it("keeps a half-done old lesson as the current one, with the kept exercises solved", () => {
    const solved = new Set([...old("py-hello"), ...old("py-vars", 9)]);
    expect(currentLesson(lessons, solved)?.id).toBe("py-vars");
    expect(solvedIn(lessons[1], solved)).toBe(3);
  });

  it("starts at the beginning, and respects skipping ahead", () => {
    expect(currentLesson(lessons, new Set())?.id).toBe("py-hello");
    expect(currentLesson(lessons, new Set(["paper:print", "py-for:12"]))?.id).toBe("py-for");
  });
});
