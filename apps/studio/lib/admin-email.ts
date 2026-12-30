// The emails an admin writes to people one by one. The preview on the page and
// the email itself are made here, so what is shown is what arrives.
import { button, emailPage, escapeHtml, FESTIVE, paragraph, SKY, type Theme } from "@/lib/email-look";

export type Look = "everyday" | "festive";
export type Message = { subject: string; body: string; /** Festive puts New Year fireworks at the top. */ look?: Look };
export const isLook = (x: unknown): x is Look => x === "everyday" || x === "festive";

const ADDRESSES = `For your projects, your courses and the editor, go to:

https://studio.spanway.si

For the PDF tools, such as merging and compressing files, go to:

https://pdf.spanway.si

The old address, pdf.idealsoftwaresolutions.com, no longer opens either of them. If you saved it, please save the new ones instead.`;

/** The year being wished for from the middle of December to the middle of January. */
function newYear(now: Date): number | null {
  const [month, day] = [now.getMonth(), now.getDate()];
  if (month === 11 && day >= 15) return now.getFullYear() + 1;
  return month === 0 && day <= 15 ? now.getFullYear() : null;
}

/** The ready-made message. Its festive words suit the days on both sides of New Year. */
export function addressChange(now = new Date()): Message {
  const year = newYear(now);
  if (year) return {
    look: "festive",
    subject: "New year, new home for Studio",
    body: `Hello {name},

We hope the festive season has brought you some rest, and good time with the people who matter to you.

Studio starts ${year} in a new home. We have moved from Ideal Software Solutions to Spanway. You are one of the people who use Studio most, so we wanted you to hear it from us first.

${ADDRESSES}

Thank you for all the work you did with us in ${year - 1}. We wish you a happy, healthy and successful ${year}.

Warm wishes,
The Studio team`,
  };
  return {
    look: "everyday",
    subject: "Studio has a new address",
    body: `Hello {name},

Studio has moved from Ideal Software Solutions to a new home, Spanway. You are one of the people who use it most, so we wanted you to hear it from us first.

${ADDRESSES}

Thank you for using Studio.

The Studio team`,
  };
}

const TITLES = /^(dr|prof|professor|mr|mrs|ms|miss|rev)\.?$/i;

/** What to call someone: "Thandi", but "Dr Zanele Dlamini" keeps the title. */
export function greetingName(fullName: string): string {
  const name = fullName.replace(/\s+/g, " ").trim();
  const words = name.split(" ");
  if (words.length > 1 && TITLES.test(words[0])) return name;
  const first = words[0];
  return first === first.toLowerCase() || (first.length > 2 && first === first.toUpperCase())
    ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase()
    : first;
}

/** Puts the person's name where {name} stands. With no name, "Hello {name}," becomes "Hello,". */
export function personal(message: Message, fullName: string): Message {
  const name = greetingName(fullName);
  const fill = (text: string) => (name ? text.replace(/\{name\}/gi, () => name) : text.replace(/[ \t]*\{name\}/gi, ""));
  return { ...message, subject: fill(message.subject).replace(/\s+/g, " ").trim(), body: fill(message.body).trim() };
}

const LONE_LINK = /^https?:\/\/[^\s<>"']+$/;

/** Someone's own words as HTML. A web address on a line of its own becomes a
 *  button that shows the address. */
export function bodyHtml(body: string, theme: Theme): string {
  let buttons = 0;
  return body.split(/\n\s*\n/).flatMap((part) => {
    const out: string[] = [];
    let lines: string[] = [];
    const flush = () => {
      if (lines.length) {
        const text = escapeHtml(lines.join("\n"))
          .replace(/https?:\/\/(?:(?!&#(?:34|39|60|62);)\S)+?(?=[.,;:!?)]*(?:\s|$|&#(?:34|39|60|62);))/g, `<a href="$&" style="color:${theme.deep};font-weight:600">$&</a>`)
          .replace(/\n/g, "<br>");
        out.push(paragraph(text));
      }
      lines = [];
    };
    for (const line of part.split("\n")) {
      const link = line.trim();
      if (!LONE_LINK.test(link)) { lines.push(line); continue; }
      flush();
      out.push(button(link, link.replace(/^https?:\/\//, "").replace(/\/$/, ""), theme.buttons[buttons++ % theme.buttons.length]));
    }
    flush();
    return out;
  }).join("\n");
}

/** The first words after the greeting, for the line beside the subject. */
const opening = (body: string) => {
  const parts = body.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  return ((parts.length > 1 && /,$/.test(parts[0]) ? parts[1] : parts[0]) ?? "").slice(0, 140);
};

/** `message` already has the person's name in it. */
export function emailHtml({ subject, body, look }: Message, action?: { url: string; label: string }): string {
  const theme = look === "festive" ? FESTIVE : SKY;
  return emailPage({
    theme, title: subject, preview: opening(body),
    under: look === "festive" ? "Season’s greetings from all of us at Studio" : "",
    content: bodyHtml(body, theme) + (action ? button(action.url, action.label, theme.buttons[0]) : ""),
    footer: "You got this email because you have a Studio account.",
  });
}
