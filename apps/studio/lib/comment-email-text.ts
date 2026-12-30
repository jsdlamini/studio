// The words and look of the email about new comments on a paper. No database here.
import { greetingName } from "@/lib/admin-email";
import { wordDiff } from "@/lib/comment-anchor";
import { box, button, emailPage, escapeHtml, paragraph, siteUrl, SKY } from "@/lib/email-look";

export type NewComment = { author: string; reply: boolean; quote: string; body: string; /** The new words, for a suggested change. */ replacement: string | null };

/** The rest is a click away. */
const SHOWN = 6;
const line = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
const list = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? "");

/** What was crossed out and put in, with only a few of the words around it. */
function changeHtml(before: string, after: string): string {
  const [a, b] = [line(before), line(after)];
  // The same words at both ends are left out first: comparing pages is slow.
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a[start] === b[start]) start++;
  while (start > 0 && start < Math.max(a.length, b.length) && a[start - 1] !== " ") start--;
  let end = 0;
  while (end < most - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  while (end > 0 && a.at(-end) !== " ") end--;
  const head = a.slice(0, start);
  const tail = end ? a.slice(-end) : "";
  const parts = wordDiff(a.slice(start, a.length - end), b.slice(start, b.length - end));
  const shown = parts.slice(0, 12).map((p) => {
    if (p.kind === "out") return `<del style="color:#a02c3b">${escapeHtml(cut(p.text, 240))}</del> `;
    if (p.kind === "in") return `<ins style="color:#1b6b43;font-weight:700;text-decoration:none">${escapeHtml(cut(p.text, 240))}</ins>`;
    return escapeHtml(p.text.length > 120 ? `${p.text.slice(0, 50)}…${p.text.slice(-50)}` : p.text);
  });
  return escapeHtml(head.length > 60 ? `…${head.slice(-50)}` : head) + shown.join("") + (parts.length > 12 ? "…" : escapeHtml(tail.length > 60 ? `${tail.slice(0, 50)}…` : tail));
}

function card(c: NewComment): string {
  const words = c.replacement !== null ? changeHtml(c.quote, c.replacement) : escapeHtml(cut(line(c.quote), 200));
  const about = c.reply ? "replied" : c.replacement !== null ? "suggests a change" : "commented";
  return box(
    `<p style="margin:0"><strong>${escapeHtml(cut(line(c.author), 60))}</strong> ${about}</p>`
    + (words ? `<div style="margin:8px 0 0;padding:0 0 0 12px;border-left:3px solid ${SKY.buttons[1]};font-size:15px;line-height:23px;color:#43506b">${words}</div>` : "")
    + (c.body ? `<p style="margin:10px 0 0">${escapeHtml(cut(c.body.trim(), 600)).replace(/\r?\n/g, "<br>")}</p>` : ""),
    SKY
  );
}

function plain(c: NewComment): string {
  const who = cut(line(c.author), 60);
  const words = cut(line(c.quote), 200);
  const body = cut(c.body.trim(), 600);
  if (c.reply) return `${who} replied about “${words}”:\n${body}`;
  if (c.replacement === null) return `${who} commented on “${words}”:\n${body}`;
  const to = cut(line(c.replacement), 200);
  return `${who} suggests ${to ? `changing “${words}” to “${to}”` : `taking out “${words}”`}.${body ? `\n${body}` : ""}`;
}

/** Everything the mail service needs. `comments` is oldest first, and never
 *  empty. `stopToken` is the reader's own. */
export function commentEmail({ paper, fullName, comments, url, stopToken }: { paper: string; fullName: string; comments: NewComment[]; url: string; stopToken: string }) {
  const name = greetingName(fullName);
  const hello = name ? `Hello ${name},` : "Hello,";
  const title = cut(line(paper), 80) || "Untitled paper";
  const replies = comments.filter((c) => c.reply).length;
  const changes = comments.filter((c) => !c.reply && c.replacement !== null).length;
  const what = list([
    ...count(comments.length - replies - changes, "new comment", "new comments"),
    ...count(changes, "suggested change", "suggested changes"),
    ...count(replies, "reply", "replies"),
  ]);
  const authors = [...new Set(comments.map((c) => cut(line(c.author), 60)))];
  const who = authors.length > 2 ? `${authors[0]} and ${authors.length - 1} others` : list(authors);
  const did = replies === comments.length ? "replied to a comment on" : changes === comments.length ? `suggested ${changes === 1 ? "a change" : "changes"} to` : "commented on";
  const shown = comments.slice(0, SHOWN);
  const more = comments.length > SHOWN ? `There ${comments.length - SHOWN === 1 ? "is 1 more" : `are ${comments.length - SHOWN} more`} in Studio.` : "";
  const intro = `Your paper has ${what}.`;
  const label = "Open the comments";
  const stop = `${siteUrl()}/reminders?token=${stopToken}&about=comments`;
  const why = `You got this email because you can edit “${title}” in Studio.`;
  return {
    subject: `${who} ${did} “${title}”`,
    html: emailPage({
      // Not the comments themselves in the preview: it shows on a locked phone.
      theme: SKY, title: `${who} ${did} your paper`, under: title, preview: intro,
      content: paragraph(escapeHtml(hello)) + paragraph(escapeHtml(intro)) + shown.map(card).join("\n") + (more ? paragraph(more) : "") + button(url, label, SKY.buttons[0]),
      footer: `${escapeHtml(why)} <a href="${escapeHtml(stop)}" style="color:#53607b">Stop emails about comments</a>.`,
    }),
    text: [hello, intro, ...shown.map(plain), ...(more ? [more] : []), `${label}: ${url}`, `${why} Stop emails about comments: ${stop}`].join("\n\n"),
    headers: { "List-Unsubscribe": `<${siteUrl()}/api/reminders/stop?token=${stopToken}&about=comments>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}
