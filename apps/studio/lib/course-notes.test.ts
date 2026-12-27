import { describe, expect, it } from "vitest";
import { byTopic, hideAnswers, markMaths, nextSession, noteProblem, quizzesIn, splitNote, webAddress } from "./course-notes";

const NOTE = `# Loops

Read this first.

\`\`\`python
for i in range(3):
    print(i)
\`\`\`

\`\`\`text
plain
\`\`\`

\`\`\`quiz
How many lines are printed?
- 2
- [x] 3
- [ ] 4
\`\`\`
Done.`;

describe("notes", () => {
  it("finds the code that runs and the quick checks, and keeps the rest", () => {
    expect(splitNote(NOTE).map((p) => p.kind)).toEqual(["text", "code", "text", "quiz", "text"]);
    expect(splitNote(NOTE)[1]).toMatchObject({ language: "python", code: "for i in range(3):\n    print(i)" });
    expect(quizzesIn(NOTE)[0]).toEqual({ kind: "quiz", index: 0, question: "How many lines are printed?", options: ["2", "3", "4"], correct: 1 });
    expect(splitNote(NOTE)[2]).toMatchObject({ text: expect.stringContaining("```text\nplain\n```") });
  });

  it("never sends the right answer to a student who has not answered", () => {
    const hidden = hideAnswers(NOTE, () => false);
    expect(hidden).not.toMatch(/\[x\]/i);
    expect(quizzesIn(hidden)[0]).toMatchObject({ options: ["2", "3", "4"], correct: null });
    expect(hideAnswers(NOTE, () => true)).toBe(NOTE);
    expect(hideAnswers("~~~quiz\nQ\n- [X] a\n- b", () => false)).not.toMatch(/\[x\]/i);
  });

  it("says what is wrong with a quick check", () => {
    expect(noteProblem(NOTE)).toBeNull();
    expect(noteProblem("```quiz\nQ?\n- a\n- b\n```")).toContain("[x]");
    expect(noteProblem("```quiz\nQ?\n- [x] a\n```")).toContain("two answers");
  });

  it("marks maths but not prices or code", () => {
    expect(markMaths("Area is $\\pi r^2$.")).toBe("Area is `$\\pi r^2$`.");
    expect(markMaths("It costs $5 or $6 today")).toBe("It costs $5 or $6 today");
    expect(markMaths("`$HOME$` stays")).toBe("`$HOME$` stays");
    expect(markMaths("$$\nx = 1\n$$")).toContain("```math\nx = 1\n```");
  });
});

describe("links and classes", () => {
  it("accepts web addresses only", () => {
    expect(webAddress("meet.google.com/abc-defg-hij")).toBe("https://meet.google.com/abc-defg-hij");
    expect(webAddress("http://example.com:8080/a")).toBe("http://example.com:8080/a");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "hello", "", "file:///etc/passwd"]) expect(webAddress(bad)).toBeNull();
  });

  const at = (iso: string) => new Date(iso);
  const once = { startsAt: "2027-02-01T08:00:00Z", minutes: 60, weekly: false, until: null };
  it("opens ten minutes early and closes at the end", () => {
    expect(nextSession(once, at("2027-02-01T07:49:00Z"))?.live).toBe(false);
    expect(nextSession(once, at("2027-02-01T07:50:00Z"))?.live).toBe(true);
    expect(nextSession(once, at("2027-02-01T08:59:00Z"))?.live).toBe(true);
    expect(nextSession(once, at("2027-02-01T09:00:00Z"))).toBeNull();
  });
  it("moves a weekly class on to the next week, until its last day", () => {
    const weekly = { ...once, weekly: true, until: "2027-02-15T23:59:59Z" };
    expect(nextSession(weekly, at("2027-02-01T09:00:00Z"))?.start.toISOString()).toBe("2027-02-08T08:00:00.000Z");
    expect(nextSession(weekly, at("2027-02-08T08:30:00Z"))).toMatchObject({ live: true });
    expect(nextSession(weekly, at("2027-02-15T09:30:00Z"))).toBeNull();
  });
  it("sorts weeks by number, loose notes last", () => {
    expect(byTopic([{ topic: "" }, { topic: "Week 10" }, { topic: "Week 2" }, { topic: "Week 10" }]).map((g) => [g.topic, g.items.length])).toEqual([["Week 2", 1], ["Week 10", 2], ["", 1]]);
  });

  it("reads a block with more words after its language, so no answer shows as text", () => {
    const parts = splitNote("```python run\nprint(1)\n```\n\n```quiz\nHow many?\n- 2\n- [x] 3\n```");
    expect(parts.map((p) => p.kind)).toEqual(["code", "quiz"]);
  });
});
