import { describe, expect, it } from "vitest";
import { ADDRESS_CHANGE, emailHtml, greetingName, personal } from "./admin-email";

describe("emails to frequent users", () => {
  it("calls people by name", () => {
    expect(["Thandi Nkosi", "SIZWE MASEKO", "musa", "Dr Zanele Dlamini", "  ", "AJ Zwane"].map(greetingName))
      .toEqual(["Thandi", "Sizwe", "Musa", "Dr Zanele Dlamini", "", "AJ"]);
    expect(personal({ subject: "{name}, news", body: "Hello {Name}," }, "A$& B")).toEqual({ subject: "A$&, news", body: "Hello A$&," });
    expect(personal({ subject: "News", body: "Hello {name},\nHi" }, "").body).toBe("Hello,\nHi");
  });

  it("makes a button of an address that stands alone, and a link of one in a sentence", () => {
    const html = emailHtml({ subject: "", body: "See https://a.example/x?a=1&b=2. Or:\nhttps://studio.spanway.si/\nBye" });
    expect(html).toContain(`<a href="https://a.example/x?a=1&#38;b=2" style="color:#1c2b4a;font-weight:600">https://a.example/x?a=1&#38;b=2</a>. Or:</p>`);
    expect(html).toMatch(/<a href="https:\/\/studio\.spanway\.si\/"[^>]*>studio\.spanway\.si<\/a><\/td>/);
    expect(emailHtml({ subject: "", body: `<img src=x onerror="a()">` })).not.toContain("<img");
  });

  it("gives both new addresses in the ready-made message", () => {
    const html = emailHtml(personal(ADDRESS_CHANGE, "Thandi Nkosi"));
    expect(html).toContain("Hello Thandi,");
    for (const a of ["studio", "pdf"]) expect(html).toContain(`href="https://${a}.spanway.si"`);
    expect(html).not.toContain("{name}");
  });
});
