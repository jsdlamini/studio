import { describe, expect, it } from "vitest";
import { normalizeJoinCode, parseClassList } from "./class-list";
import { newJoinCode } from "./join-code";

describe("normalizeJoinCode", () => {
  it.each([
    ["ab3 k9x", "AB3K9X"],
    ["AB3-K9X", "AB3K9X"],
    ["https://studio.spanway.si/join?code=AB3K9X", "AB3K9X"],
    ["Join here: https://studio.spanway.si/join?x=1&code=ab3k9x#top", "AB3K9X"],
    ["  ", ""],
  ])("reads %s", (input, expected) => expect(normalizeJoinCode(input)).toBe(expected));
});

describe("parseClassList", () => {
  it("finds numbers and emails in any column and skips headings", () => {
    const { entries, skipped } = parseClassList(
      "Student No,Surname,Email\n202012345,Dlamini,Thandi@Example.com\nMamba;Sipho;202099999\nlindiwe@example.com\n\n202012345,Dlamini,"
    );
    expect(entries).toEqual([
      { studentId: "202012345", email: "thandi@example.com" },
      { studentId: "202099999", email: "" },
      { studentId: "", email: "lindiwe@example.com" },
    ]);
    expect(skipped).toEqual(["Student No,Surname,Email"]);
  });
});

describe("newJoinCode", () => {
  it("never uses characters that look alike", () => {
    for (let i = 0; i < 200; i++) expect(newJoinCode()).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
  });
});
