import { describe, expect, it } from "vitest";
import { signEmail } from "./early-signs";
import { toHtml } from "./sign-emails";
import { addressChange, emailHtml, greetingName, personal } from "./admin-email";

describe("emails to frequent users", () => {
  it("calls people by name", () => {
    expect(["Thandi Nkosi", "SIZWE MASEKO", "musa", "Dr Zanele Dlamini", "  ", "AJ Zwane"].map(greetingName))
      .toEqual(["Thandi", "Sizwe", "Musa", "Dr Zanele Dlamini", "", "AJ"]);
    expect(personal({ subject: "{name}, news", body: "Hello {Name}," }, "A$& B")).toEqual({ subject: "A$&, news", body: "Hello A$&," });
    expect(personal({ subject: "News", body: "Hello {name},\nHi" }, "").body).toBe("Hello,\nHi");
  });

  it("makes a button of an address that stands alone, and a link of one in a sentence", () => {
    const html = emailHtml({ subject: "", body: "See https://a.example/x?a=1&b=2. Or:\nhttps://studio.spanway.si/\nBye" });
    expect(html).toContain(`<a href="https://a.example/x?a=1&#38;b=2" style="color:#8d3141;font-weight:600">https://a.example/x?a=1&#38;b=2</a>. Or:</p>`);
    expect(html).toMatch(/<a href="https:\/\/studio\.spanway\.si\/"[^>]*>studio\.spanway\.si<\/a><\/td>/);
    expect(emailHtml({ subject: "", body: `<img src=x onerror="a()">` })).not.toContain("<img src=x");
  });

  it("gives both new addresses in the ready-made message", () => {
    for (const day of ["2026-12-30T10:00:00", "2027-03-02T10:00:00"]) {
      const html = emailHtml(personal(addressChange(new Date(day)), "Thandi Nkosi"));
      expect(html).toContain("Hello Thandi,");
      for (const a of ["studio", "pdf"]) expect(html).toContain(`href="https://${a}.spanway.si"`);
      expect(html).not.toContain("{name}");
    }
  });

  it("is festive around New Year only, and wishes for the right year on both sides of it", () => {
    const at = (day: string) => addressChange(new Date(`${day}T10:00:00`));
    expect(at("2026-12-30")).toEqual(at("2027-01-03"));
    expect(at("2027-01-03").body).toContain("successful 2027");
    expect(emailHtml(at("2026-12-30"))).toContain("/email/new-year.jpg");
    for (const day of ["2026-12-14", "2027-01-16", "2027-06-01"]) {
      expect(at(day).look).toBe("everyday");
      expect(emailHtml(at(day))).not.toMatch(/new-year|festive|2027/);
    }
  });

  it("shows the opening words beside the subject, not the greeting", () => {
    expect(emailHtml({ subject: "S", body: "Hello Thandi,\n\nBig <news>." })).toContain('opacity:0">Big &#60;news&#62;.');
  });

  it("keeps marks out of the line that shows on a locked phone", () => {
    const course = { id: 2, code: "CSC302", title: "Databases" };
    const html = toHtml(signEmail(course, "Thandi", ["Your average so far is 41%."]), course, "https://x.example/course/2");
    expect(html).toContain("Your average so far is 41%.");
    expect(html.slice(0, html.indexOf("<h1"))).not.toContain("41%");
  });
});
