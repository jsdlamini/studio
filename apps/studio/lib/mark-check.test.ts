import { describe, expect, it } from "vitest";
import { averageSoFar, checkPaste, doubtfulMarks, doubtfulMaximums, filterStudents, findStudents, missingMarks, readMark, readPaste, untouchedItems, unusualMark, type Mark, type Sheet } from "./mark-check";
import { DEFAULT_RULE, defaultCap, type AssessKind } from "./assessment-ca";
import { earlySigns, signEmail } from "./early-signs";

const student = (name: string, surname: string, studentId: string) => ({ userId: `u-${studentId}`, name, surname, studentId, programme: "" });
const nomcebo = student("Nomcebo", "Dlamini", "202304417");
const thandeka = student("Thandeka", "Simelane", "202304471");
const bongani = student("Bongani", "Mamba", "202302265");
const students = [nomcebo, thandeka, bongani];
const item = (id: number, title: string, maxMarks = 100) => {
  const kind = title.split(" ")[0].toLowerCase() as AssessKind;
  const order = Number(title.split(" ")[1]);
  return { id, kind, order, title, maxMarks, cap: defaultCap(kind, order), share: 0 };
};
const test1 = item(1, "Test 1");
const test2 = item(2, "Test 2");
const practical1 = item(11, "Practical 1", 20);
const sheet = (marks: Mark[], more: Partial<Sheet> = {}): Sheet => ({ students, items: [practical1, test1, test2], marks, rule: DEFAULT_RULE, ...more });
const m = (itemId: number, s: { studentId: string }, score: number | null, absent = false): Mark => ({ itemId, studentId: s.studentId, score, absent });

describe("readMark", () => {
  it("reads marks the ways people write them", () => {
    expect(readMark(" 7,5 ", 10)).toEqual({ entry: { score: 7.5, absent: false } });
    expect(readMark("82%", 100)).toEqual({ entry: { score: 82, absent: false } });
    expect(readMark("ABS", 10)).toEqual({ entry: { score: null, absent: true } });
    expect(readMark("", 10)).toEqual({ entry: { score: null, absent: false } });
    expect(readMark("0", 10)).toEqual({ entry: { score: 0, absent: false } });
  });
  it("refuses what can't be a mark", () => {
    for (const [text, max] of [["780", 100], ["-5", 100], ["11", 10], ["seven", 10], ["1e2", 100], ["7.555", 10], ["82%", 50], ["7 5", 100]] as const) {
      expect(readMark(text, max), text).toHaveProperty("problem");
    }
  });
});

describe("findStudents", () => {
  it("finds by the last digits, any part of the number, or a name", () => {
    expect(findStudents(students, "471")).toEqual([thandeka]);
    expect(findStudents(students, "2023044")).toEqual([nomcebo, thandeka]);
    expect(findStudents(students, "202302265")).toEqual([bongani]);
    expect(findStudents(students, "sim")).toEqual([thandeka]);
    expect(findStudents(students, "dlamini nom")).toEqual([nomcebo]);
    expect(findStudents(students, "999")).toEqual([]);
    expect(findStudents(students, "  ")).toEqual([]);
  });
});

describe("filterStudents", () => {
  const list = [
    { ...nomcebo, group: "Group 1", programme: "BSc IT" }, { ...thandeka, group: "Group 2", programme: "BSc IS" },
    { ...bongani, group: "Group 1", programme: "B.Eng" }, { ...student("José", "da Silva", "A/17"), group: "Group 12", programme: "BSc IT" },
  ];
  const names = (q: string) => filterStudents(list, q).map((s) => s.name);
  it("filters by number, name, group or programme, and shows everyone for an empty search", () => {
    expect(names("")).toHaveLength(4);
    expect(names("471")).toEqual(["Thandeka"]);
    expect(names("202304417")).toEqual(["Nomcebo"]);
    expect(names("DLAMINI")).toEqual(["Nomcebo"]);
    expect(names("simelane thandeka")).toEqual(["Thandeka"]);
    expect(names("lami")).toEqual(["Nomcebo"]);
    expect(names("jose")).toEqual(["José"]);
    expect(names("a/17")).toEqual(["José"]);
    expect(names("group 1")).toEqual(["Nomcebo", "Bongani"]);
    expect(names("bsc it")).toEqual(["Nomcebo", "José"]);
    expect(names("nobody")).toEqual([]);
  });
});

describe("unusualMark", () => {
  it("spots a missing digit and swapped digits", () => {
    expect(unusualMark(6, 100, [58, 62, 60])).toEqual({ usual: 60, meant: 60 });
    expect(unusualMark(18, 100, [80, 78])).toEqual({ usual: 79, meant: 81 });
  });
  it("stays quiet for normal marks and when there is little to go by", () => {
    expect(unusualMark(45, 100, [58, 62])).toBeNull();
    expect(unusualMark(6, 100, [60])).toBeNull();
    expect(unusualMark(12, 20, [58, 62])).toBeNull();
  });
});

describe("safety check", () => {
  it("lists impossible marks before unlikely ones", () => {
    const found = doubtfulMarks(sheet([m(1, nomcebo, 6), m(2, nomcebo, 60), m(11, nomcebo, 12), m(1, bongani, 780), m(2, bongani, -5)]));
    expect(found.map((d) => [d.student.surname, d.score, d.impossible])).toEqual([["Mamba", 780, true], ["Mamba", -5, true], ["Dlamini", 6, false]]);
  });
  it("asks about an item whose marks are all far below what it is out of", () => {
    const five = Array.from({ length: 5 }, (_, i) => student("S", String(i), `90${i}`));
    const s = sheet(five.map((x, i) => m(1, x, 5 + i)), { students: five });
    expect(doubtfulMaximums(s)).toEqual([{ item: test1, highest: 9 }]);
    expect(doubtfulMaximums({ ...s, items: [{ ...test1, maxMarks: 10 }] })).toEqual([]);
  });
  it("does not suggest changing marks when it is the maximum that is wrong", () => {
    const five = Array.from({ length: 5 }, (_, i) => student("S", String(i), `90${i}`));
    const s = sheet(five.flatMap((x, i) => [m(1, x, 5 + i), m(2, x, 70), m(11, x, 14)]), { students: five });
    expect(doubtfulMarks(s)).toEqual([]);
  });
  it("does not take good practicals out of 10 and weaker tests in percent for mistakes", () => {
    const many = Array.from({ length: 12 }, (_, i) => student("S", String(i), `90${i}`));
    const p = [11, 12, 13].map((id, i) => item(id, `Practical ${i + 1}`, 10));
    const marks = many.flatMap((x, i) => [...p.map((q) => m(q.id, x, 8 + (i % 3))), m(1, x, 42 + i), m(2, x, 40 + i)]);
    const s = sheet(marks, { students: many, items: [...p, test1, test2] });
    expect(doubtfulMaximums(s)).toEqual([]);
    expect(doubtfulMarks(s)).toEqual([]);
    // A real slip still shows: 5 where about 50 is usual, and 85 out of 10.
    const slips = marks.map((x) => (x.studentId === "9011" && x.itemId === 1 ? { ...x, score: 5 } : x.studentId === "902" && x.itemId === 12 ? { ...x, score: 85 } : x));
    expect(doubtfulMarks({ ...s, marks: slips }).map((d) => [d.student.studentId, d.item.title, d.score, d.impossible])).toEqual([["902", "Practical 2", 85, true], ["9011", "Test 1", 5, false]]);
  });
  it("points out a practical nobody has a mark for, but not a spare test", () => {
    const four = [1, 2, 3, 4].map((n) => item(10 + n, `Practical ${n}`, 10));
    const items = [...four, test1, test2, item(3, "Test 3")];
    const marks = [m(11, nomcebo, 8), m(12, nomcebo, 8), m(13, nomcebo, 8), m(1, nomcebo, 60), m(2, nomcebo, 60)];
    expect(untouchedItems(sheet(marks, { items })).map((i) => i.title)).toEqual(["Practical 4"]);
    expect(untouchedItems(sheet(marks, { items, rule: { ...DEFAULT_RULE, blanks: "skip" } }))).toEqual([]);
    expect(untouchedItems(sheet([], { items }))).toEqual([]);
  });
  it("names who is missing once most of the class is marked", () => {
    expect(missingMarks(sheet([m(1, nomcebo, 50), m(1, bongani, null, true)]))).toEqual([{ item: test1, students: [thandeka] }]);
    expect(missingMarks(sheet([m(1, nomcebo, 50)]))).toEqual([]);
  });
});

describe("averageSoFar and early signs", () => {
  it("counts only marked work, and an absence as zero", () => {
    expect(averageSoFar(sheet([]), nomcebo.studentId)).toBeNull();
    expect(averageSoFar(sheet([m(1, nomcebo, 70)]), nomcebo.studentId)).toBe(70);
    // 0.6 × 70 + 0.4 × (10 of 20)
    expect(averageSoFar(sheet([m(1, nomcebo, 70), m(11, nomcebo, 10)]), nomcebo.studentId)).toBe(62);
    expect(averageSoFar(sheet([m(1, nomcebo, 70), m(2, nomcebo, null, true)]), nomcebo.studentId)).toBe(35);
  });
  it("gives each reason, most reasons first, and leaves out students doing fine", () => {
    const signs = earlySigns(sheet([m(1, nomcebo, 75), m(2, nomcebo, 41), m(1, thandeka, 80), m(2, thandeka, 82), m(1, bongani, 40), m(2, bongani, null, true)]), [{ id: 5, title: "Loops", canStillHandIn: true, userIds: [bongani.userId] }]);
    expect(signs.map((s) => [s.student.surname, s.reasons.map((r) => r.text)])).toEqual([
      ["Mamba", ["Average 20% so far", "Absent from Test 2", "Not handed in: Loops"]],
      ["Dlamini", ["Dropped from 75% to 41% in Test 2"]],
    ]);
  });
  it("words the student's email kindly, with no marks in the subject", () => {
    const [sign] = earlySigns(sheet([m(1, nomcebo, 75), m(2, nomcebo, 41)]), [{ id: 5, title: "Loops", canStillHandIn: false, userIds: [nomcebo.userId] }]);
    const email = signEmail({ code: "CSC213", title: "Programming" }, "Nomcebo", sign.reasons.map((r) => r.message));
    expect(email.subject).toBe("CSC213: a note about your progress");
    expect(email.messages).toEqual(["Your score dropped from 75% to 41% in Test 2.", "You didn’t hand in “Loops” on time, and you risk losing those marks."]);
  });
  it("says nothing before there is anything to go by", () => {
    expect(earlySigns(sheet([]), [])).toEqual([]);
  });
});

describe("a pasted list", () => {
  const check = (text: string, marks: Mark[] = [], fixes = {}) => checkPaste(readPaste(text, students, "Test 2"), { students, marks }, test2, fixes);

  it("matches by student number and says what is wrong with the rest", () => {
    const rows = check("No.\tName\tID\tMark\n1\tDlamini N\t202304417\t72\n2\tSimelane\t202304471\t640\n3\tDube\t202309911\t58\n4\tMamba\t202302265\t");
    expect(rows.map((r) => [r.student?.surname ?? null, r.status, r.problem])).toEqual([
      ["Dlamini", "ready", null], ["Simelane", "problem", "640 is above 100."], [null, "problem", "Not in this class"], ["Mamba", "empty", null],
    ]);
    expect(rows[0].source).toBe("Dlamini N 202304417");
  });
  it("uses the column named after the test, and offers the others", () => {
    const grid = readPaste("ID,Test 1,Test 2,CA\n202304417,50,72,61\n202304471,60,88,74", students, "Test 2");
    expect(grid.markColumns.map((c) => c.label)).toEqual(["Test 1", "Test 2", "CA"]);
    expect(grid.markColumn).toBe(2);
  });
  it("reads plain lines, decimal commas and absences", () => {
    expect(check("202304417 72\n202304471 absent").map((r) => r.entry)).toEqual([{ score: 72, absent: false }, { score: null, absent: true }]);
    expect(check("202304417;72,5\n202304471;60").map((r) => r.entry?.score)).toEqual([72.5, 60]);
  });
  it("accepts a list of names only when each fits one student", () => {
    expect(check("DLAMINI Nomcebo\t72\nMamba\t50").map((r) => r.status)).toEqual(["ready", "problem"]);
  });
  it("refuses a student listed twice with different marks", () => {
    expect(check("202304417\t72\n202304417\t27\n202304471\t60").map((r) => r.status)).toEqual(["problem", "problem", "ready"]);
  });
  it("shows what is replaced, skips what is already saved, and takes corrections", () => {
    const marks = [m(2, nomcebo, 72), m(2, thandeka, 50)];
    expect(check("202304417\t72\n202304471\t88", marks).map((r) => [r.status, r.before.score])).toEqual([["same", 72], ["ready", 50]]);
    expect(check("202309911\t580", [], { 0: { studentId: bongani.studentId, text: "58" } })[0]).toMatchObject({ status: "ready", entry: { score: 58 } });
  });
  it("does not take a student number for a mark when only numbers are pasted", () => {
    expect(readPaste("202304417\n202304471", students, "Test 2").markColumn).toBeNull();
  });
});
