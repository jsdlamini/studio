import { describe, expect, it } from "vitest";
import { commentEmail, type NewComment } from "./comment-email-text";

const one: NewComment = { author: "Dr Gugu Dlamini", reply: false, quote: "four\n  regions", body: "Which <b>four</b>?\nName them.", replacement: null };
const change: NewComment = { ...one, quote: "The results was clear", replacement: "The results were clear", body: "" };
const mail = (comments: NewComment[], fullName = "THANDI Nkosi") => commentEmail({ paper: "Rain & maize", fullName, comments, url: "https://x/y?project=p&comments=open", stopToken: "tok" });

describe("the email about new comments", () => {
  it("says who, what and where", () => {
    const m = mail([one]);
    expect(m.subject).toBe("Dr Gugu Dlamini commented on “Rain & maize”");
    expect(m.text).toContain("Hello Thandi,\n\nYour paper has 1 new comment.\n\nDr Gugu Dlamini commented on “four regions”:\nWhich <b>four</b>?\nName them.");
    expect(m.text).toContain("https://x/y?project=p&comments=open");
    expect(mail([change]).subject).toBe("Dr Gugu Dlamini suggested a change to “Rain & maize”");
    expect(mail([{ ...one, reply: true }]).subject).toBe("Dr Gugu Dlamini replied to a comment on “Rain & maize”");
    expect(mail([one, change, { ...one, author: "Musa", reply: true }]).text).toContain("1 new comment, 1 suggested change and 1 reply");
    expect(mail(["A", "B", "C"].map((author) => ({ ...one, author }))).subject).toMatch(/^A and 2 others commented/);
  });

  it("keeps the words safe, and out of the line a locked phone shows", () => {
    const { html } = mail([one]);
    expect(html).not.toContain("<b>");
    expect(html).toContain("Name them.");
    expect(/display:none[^>]*>([^&]*)/.exec(html)![1]).toBe("Your paper has 1 new comment.");
  });

  it("shows what a suggestion changes, also when it takes words out", () => {
    expect(mail([change]).html).toMatch(/results <del[^>]*>was<\/del> <ins[^>]*>were<\/ins> clear/);
    expect(mail([{ ...change, replacement: "" }]).text).toContain("suggests taking out “The results was clear”.");
    const long = "word ".repeat(300);
    expect(mail([{ ...change, quote: `${long}bad ${long}`, replacement: `${long}good ${long}` }]).html).toMatch(/…[^<]{40,60}<del[^>]*>bad<\/del> <ins[^>]*>good<\/ins>[^<]{40,60}…/);
  });

  it("shows the first six and counts the rest", () => {
    const m = mail(Array.from({ length: 8 }, (_, i) => ({ ...one, body: `Note ${i + 1}.` })));
    expect(m.text).toContain("Note 6.");
    expect(m.text).not.toContain("Note 7.");
    expect(m.text).toContain("There are 2 more in Studio.");
  });

  it("stops comment emails only", () => {
    expect(mail([one]).headers["List-Unsubscribe"]).toMatch(/\/api\/reminders\/stop\?token=tok&about=comments>$/);
  });
});
