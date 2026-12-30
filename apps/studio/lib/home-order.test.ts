import { describe, expect, it } from "vitest";
import { HOLD_HOME, HOME_ORDER_KEY, orderFor, readOrder, USUAL_ORDER, writeOrder, type HomeUse } from "./home-order";

const use = (practice: number, courses: number, projects: number): HomeUse => ({
  practice: { days: practice, score: practice }, courses: { days: courses, score: courses }, projects: { days: projects, score: projects },
});

describe("the order of the front page", () => {
  it("puts the most used part first and the rest by use", () => {
    expect(orderFor(use(0, 9, 2))).toEqual(["courses", "projects", "practice"]);
    expect(orderFor(use(1, 0, 8))).toEqual(["projects", "practice", "courses"]);
    expect(orderFor(use(9, 1, 4))).toEqual(["practice", "projects", "courses"]);
  });

  it("stays as usual until there is enough to go on", () => {
    expect(orderFor(use(0, 0, 0))).toEqual(USUAL_ORDER);
    expect(orderFor(use(0, 2, 1))).toEqual(USUAL_ORDER);
  });

  it("does not swap for a small lead, only for a clear one", () => {
    expect(orderFor(use(0, 8, 9), ["courses", "projects", "practice"])[0]).toBe("courses");
    expect(orderFor(use(0, 9, 8), ["projects", "courses", "practice"])[0]).toBe("projects");
    expect(orderFor(use(0, 5, 9), ["courses", "projects", "practice"])[0]).toBe("projects");
  });

  it("keeps the order in the browser and ignores a broken copy", () => {
    const kept = new Map<string, string>();
    const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    expect(readOrder(store)).toBeNull();
    const saved = { user: "u", day: "2026-12-30", order: orderFor(use(0, 9, 2)) };
    writeOrder(store, saved);
    expect(readOrder(store)).toEqual(saved);
    for (const bad of ["{", "3", '{"user":"u","order":["courses"]}', '{"user":"u","order":["courses","courses","x"]}']) {
      kept.set(HOME_ORDER_KEY, bad);
      expect(readOrder(store)).toBeNull();
    }
    writeOrder(store, null);
    expect(kept.size).toBe(0);
    expect(HOLD_HOME).toContain(HOME_ORDER_KEY);
  });
});
