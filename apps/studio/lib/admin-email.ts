// The emails an admin writes to people one by one. The preview on the page and
// the email itself are made here, so what is shown is what arrives.
import { escapeHtml } from "@/lib/email";

export type Message = { subject: string; body: string };

export const ADDRESS_CHANGE: Message = {
  subject: "Studio has a new address",
  body: `Hello {name},

Studio has moved from Ideal Software Solutions to a new home, Spanway. You are one of the people who use it most, so we wanted you to hear it from us first.

For your projects, your courses and the editor, go to:

https://studio.spanway.si

For the PDF tools, such as merging and compressing files, go to:

https://pdf.spanway.si

The old address, pdf.idealsoftwaresolutions.com, no longer opens either of them. If you saved it, please save the new ones instead.

Thank you for using Studio.

The Studio team`,
};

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
  return { subject: fill(message.subject).replace(/\s+/g, " ").trim(), body: fill(message.body).trim() };
}

const LONE_LINK = /^https?:\/\/[^\s<>"']+$/;
const INK = "#1c2b4a";

const button = (url: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px"><tr><td bgcolor="${INK}" style="border-radius:8px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-weight:600;text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;

type Extras = { action?: { url: string; label: string }; /** Already HTML. */ footer?: string };

/** `message` already has the person's name in it. A web address on a line of
 *  its own becomes a button that shows the address. */
export function emailHtml({ body }: { body: string; subject?: string }, { action, footer = "You got this email because you have a Studio account." }: Extras = {}): string {
  const blocks = body.split(/\n\s*\n/).flatMap((paragraph) => {
    const out: string[] = [];
    let lines: string[] = [];
    const flush = () => {
      if (lines.length) {
        const text = escapeHtml(lines.join("\n"))
          .replace(/https?:\/\/(?:(?!&#(?:34|39|60|62);)\S)+?(?=[.,;:!?)]*(?:\s|$|&#(?:34|39|60|62);))/g, `<a href="$&" style="color:${INK};font-weight:600">$&</a>`)
          .replace(/\n/g, "<br>");
        out.push(`<p style="margin:0 0 16px">${text}</p>`);
      }
      lines = [];
    };
    for (const line of paragraph.split("\n")) {
      const link = line.trim();
      if (!LONE_LINK.test(link)) { lines.push(line); continue; }
      flush();
      out.push(button(link, link.replace(/^https?:\/\//, "").replace(/\/$/, "")));
    }
    flush();
    return out;
  });
  if (action) blocks.push(button(action.url, action.label));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#f4f2ec">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f4f2ec"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td bgcolor="#ffffff" style="border-radius:12px;padding:30px 32px 18px;text-align:left;font-family:Figtree,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:16px;line-height:1.55;color:${INK}">
<p style="margin:0 0 24px;font-size:21px;font-weight:700">Studio</p>
${blocks.join("\n")}
</td></tr><tr><td style="padding:16px 32px;text-align:left;font-family:Figtree,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:13px;line-height:1.5;color:#53607b">${footer} Studio is made by Spanway.</td></tr></table>
</td></tr></table></body></html>`;
}
