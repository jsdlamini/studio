import { describe, expect, it } from "vitest";
import { PAPER_STOPS } from "./first-paper";
import { LEARN_LESSONS } from "./learn-curriculum";
import { guestWeek, lessonTopic, solvesByDay, topicLabel } from "./score-week";

describe("the week's score", () => {
  it("puts the same topic together, whatever the language", () => {
    expect(["py-for:3", "cpp-for:0", "paper:loops"].map(lessonTopic)).toEqual(["for", "for", "for"]);
    expect(PAPER_STOPS.map((s) => lessonTopic(`paper:${s.id}`))).toEqual(["hello", "vars", "if", "for", "functions", "lists"]);
  });
  it("has a short name for every lesson", () => {
    for (const l of LEARN_LESSONS) expect(topicLabel(lessonTopic(l.id)), l.id).not.toBe("more");
  });
  it("uses the day where the student is, and leaves out other weeks", () => {
    const rows = [
      { key: "py-if:0", xp: 10, at: new Date("2026-12-28T22:30:00Z") },
      { key: "py-if:1", xp: 25, at: new Date("2026-12-20T10:00:00Z") },
    ];
    const days = ["2026-12-28", "2026-12-29"];
    expect(solvesByDay(rows, days, "Africa/Gaborone")).toEqual([[], [{ key: "py-if:0", xp: 10 }]]);
    expect(solvesByDay(rows, days, "UTC")).toEqual([[{ key: "py-if:0", xp: 10 }], []]);
  });
  it("counts a guest's challenges for today", () => {
    const week = guestWeek(["paper:print", "paper:variables"], "2026-12-29");
    expect(week.map((d) => d.xp)).toEqual([0, 20, 0, 0, 0, 0, 0]);
  });
});
