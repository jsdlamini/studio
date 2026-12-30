import { describe, expect, it } from "vitest";
import { isBlank, questionOrder } from "./timed-tests";

describe("timed test rules", () => {
  const items = Array.from({ length: 6 }, (_, i) => ({ id: i + 1 }));
  it("gives each student their own order, the same every time", () => {
    const order = (user: string) => questionOrder(items, 7, user).map((x) => x.id).join();
    expect(order("a")).toBe(order("a"));
    expect(new Set(Array.from({ length: 20 }, (_, i) => order(`student${i}`))).size).toBeGreaterThan(15);
    expect(order("a").split(",").sort().join()).toBe("1,2,3,4,5,6");
  });
  it("knows an untouched question from an answer", () => {
    expect(isBlank(" \n", "x = 1")).toBe(true);
    expect(isBlank("x = 1\n\n", "x = 1")).toBe(true);
    expect(isBlank("x = 2", "x = 1")).toBe(false);
  });
});
