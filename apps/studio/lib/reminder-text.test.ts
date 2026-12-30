import { describe, expect, it } from "vitest";
import { calendarFile, deadlineEmail, noticeEmail, toMessage } from "./reminder-text";

const course = { id: 3, code: "CSC111", title: "Programming" };
const now = new Date("2027-01-13T15:00:00Z"); // 17:00 in Eswatini
const work = { id: 9, title: "Loops", dueAt: "2027-01-14T15:00:00Z", allowLate: false, solved: 1, total: 3 };

describe("reminder emails", () => {
  it("says when it is due in Eswatini time, and what is left", () => {
    const e = deadlineEmail(course, "THANDI Nkosi", [work], now);
    expect(e.subject).toBe("CSC111: Loops is due tomorrow at 17:00");
    expect(e.body).toBe("Hello Thandi,\n\nLoops is due tomorrow, Thursday 14 January, at 17:00. You have solved 1 of its 3 exercises. You can’t hand in after that.");
    expect(e.action.url).toMatch(/\/course\/3\/assignment\/9$/);
    // 23:30 UTC is already the next day there.
    expect(deadlineEmail(course, "", [{ ...work, dueAt: "2027-01-13T21:30:00Z" }], now).subject).toContain("today at 23:30");
    expect(deadlineEmail(course, "", [{ ...work, dueAt: "2027-01-13T22:30:00Z", solved: 0, allowLate: true }], now).body).toMatch(/^Hello,\n\n.*tomorrow, Thursday 14 January, at 00:30.*not solved any.*marked as late/);
    expect(deadlineEmail(course, "", [work, { ...work, id: 10 }], now).subject).toBe("CSC111: 2 assignments are due soon");
  });

  it("tells a report and a timed test apart, and never how a test is going", () => {
    const report = deadlineEmail(course, "", [{ ...work, solved: 0, total: 1, report: true }], now);
    expect(report.body).toContain("still waiting for you to hand it in");
    const test = deadlineEmail(course, "", [{ ...work, title: "Test 1", test: { opensAt: "2027-01-14T13:00:00Z", minutes: 60 } }], now);
    expect(test.subject).toBe("CSC111: Test 1 closes tomorrow at 17:00");
    expect(test.body).toContain("opens tomorrow, Thursday 14 January, at 15:00 and closes tomorrow, Thursday 14 January, at 17:00. You have 60 minutes once you start.");
    expect(test.body).not.toContain("solved");
  });

  it("keeps a notice's text safe, and lets the reader stop the emails", () => {
    const e = noticeEmail(course, "Room <b>14</b>\nBring your card");
    expect(e.subject).toBe("CSC111: Room <b>14</b>");
    const m = toMessage(e, course, "tok");
    expect(m.html).not.toContain("<b>");
    expect(m.html).toContain("/reminders?token=tok");
    expect(m.headers["List-Unsubscribe"]).toMatch(/^<https?:\/\/.*\/api\/reminders\/stop\?token=tok>$/);
  });
});

describe("how reminder emails look", () => {
  const html = (w: object[]) => toMessage(deadlineEmail(course, "Thandi", w as (typeof work)[], now), course, "tok").html;
  it("shows the day, and how much is solved, but never for a test", () => {
    const one = html([{ ...work, title: "Loops <1>" }]);
    expect(one).toContain("Loops &#60;1&#62;");
    expect(one).toContain(">14</span><br>Jan");
    expect(one).toContain("1 of 3 solved");
    expect(one).not.toContain("Loops <1>");
    expect(html([{ ...work, test: { opensAt: null, minutes: 60 } }])).not.toContain("solved");
    expect(html([{ ...work, total: 1, solved: 0, report: true }])).not.toContain("solved");
  });
  it("shows every assignment when there are more", () => {
    const two = html([work, { ...work, id: 10, title: "Lists" }]);
    for (const id of [9, 10]) expect(two).toContain(`/course/3/assignment/${id}"`);
  });
});

describe("the calendar file", () => {
  it("follows the standard: escaped text, short lines, weekly classes", () => {
    const start = new Date("2027-01-18T08:00:00Z");
    const file = calendarFile([
      { uid: "a", title: `Loops, lists; ${"é".repeat(60)}`, about: "One\nTwo\\", url: "https://x.example/1", start },
      { uid: "b", title: "Class\r\nATTENDEE:x", about: "", url: "https://x.example/\r\nX:1", start, minutes: 90, weekly: { until: new Date("2027-03-01T21:59:59Z") } },
    ], now);
    expect(file.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    const plain = file.replace(/\r\n /g, "");
    expect(plain).toContain(`SUMMARY:Loops\\, lists\\; ${"é".repeat(60)}\r\n`);
    expect(plain).toContain("DESCRIPTION:One\\nTwo\\\\\r\n");
    expect(plain).toContain("DTSTART:20270118T080000Z\r\nDTEND:20270118T093000Z\r\nRRULE:FREQ=WEEKLY;UNTIL=20270301T215959Z\r\n");
    expect(plain).not.toMatch(/^(ATTENDEE|X:1)/m);
    expect(file.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});
