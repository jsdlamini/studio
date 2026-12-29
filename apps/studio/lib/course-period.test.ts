import { describe, expect, it } from "vitest";
import { addMonths, courseState, cycleName, daysBetween, daysToMove, draftProblem, nextCycle, periodPayload, readPeriod } from "./course-period";

describe("courseState", () => {
  const dates = { opensAt: "2027-01-11T00:00:00Z", closesAt: "2027-05-31T22:00:00Z" };
  it.each([["2027-01-10T23:59:59Z", "upcoming"], ["2027-01-11T00:00:00Z", "open"], ["2027-05-31T21:59:59Z", "open"], ["2027-05-31T22:00:00Z", "closed"]])("%s is %s", (now, state) =>
    expect(courseState(dates, Date.parse(now))).toBe(state));
  it("is open with no dates", () => expect(courseState({ opensAt: null, closesAt: null })).toBe("open"));
});

it.each([
  ["2027-01-11", "2027-01-17", "11 to 17 Jan 2027"],
  ["2027-01-28", "2027-02-03", "28 Jan to 3 Feb 2027"],
  ["2026-12-28", "2027-01-03", "28 Dec 2026 to 3 Jan 2027"],
  ["2027-01-11", "2027-01-11", "11 Jan 2027"],
  ["2027-02-01", "2027-03-31", "Feb to Mar 2027"],
  ["2027-08-02", "2028-05-31", "Aug 2027 to May 2028"],
  ["2027-02-01", "2027-01-31", ""],
  ["", "2027-01-31", ""],
])("names %s to %s", (first, last, name) => expect(cycleName(first, last)).toBe(name));

it("ends a cycle of months the day before", () => {
  expect(addMonths("2027-01-11", 2)).toBe("2027-03-10");
  expect(addMonths("2027-08-01", 12)).toBe("2028-07-31");
  expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
});

it("moves due dates with the first day, keeping the weekday over longer gaps", () => {
  expect(daysToMove("2027-01-04", "2027-01-13")).toBe(9);
  expect(daysToMove("2026-08-03", "2027-02-03")).toBe(182);
  expect(daysToMove("2026-08-03", "2027-08-02")).toBe(364);
});

describe("nextCycle", () => {
  const cycle = (first: string, last: string) => ({ name: "", opensAt: new Date(`${first}T00:00:00`).toISOString(), closesAt: new Date(`${last}T23:59:59`).toISOString() });
  it("is as long as the last one and follows it", () => {
    expect(nextCycle(cycle("2027-01-04", "2027-01-10"), new Date(2027, 0, 6))).toEqual({ always: false, first: "2027-01-11", last: "2027-01-17", name: "11 to 17 Jan 2027" });
  });
  it("starts tomorrow when the last one is long over", () => {
    const next = nextCycle(cycle("2026-01-01", "2026-02-28"), new Date(2027, 0, 6));
    expect(next.first).toBe("2027-01-07");
    expect(daysBetween(next.first, next.last)).toBe(58);
  });
  it("asks for the last day when the course was always open", () => {
    const next = nextCycle({ name: "", opensAt: null, closesAt: null }, new Date(2027, 0, 6));
    expect(next).toMatchObject({ first: "2027-01-07", last: "" });
    expect(draftProblem(next)).toMatch(/last day/);
  });
});

describe("what the server reads", () => {
  it("accepts a filled-in form, and counts the last day in full", () => {
    const sent = periodPayload({ always: false, first: "2027-01-11", last: "2027-01-11", name: " Short " });
    expect(readPeriod(sent)).toEqual({ ...sent, name: "Short" });
    expect(new Date(sent.closesAt!).getHours()).toBe(23);
    expect(periodPayload({ always: true, first: "", last: "2027-01-11", name: "" })).toEqual({ name: "", opensAt: null, closesAt: null });
  });
  it("explains bad dates", () => {
    expect(readPeriod({ closesAt: "2027-05-31" })).toMatch(/first day/);
    expect(readPeriod({ opensAt: "2027-01-11", closesAt: "2027-01-01" })).toMatch(/before/);
    expect(readPeriod({ opensAt: "soon" })).toMatch(/can't be read/);
    expect(readPeriod(undefined)).toEqual({ name: "", opensAt: null, closesAt: null });
  });
});
