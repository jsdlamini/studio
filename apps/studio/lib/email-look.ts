// The look that every Studio email shares. Mail apps ignore most of CSS, so
// this is tables with the colours written on each cell, and it still reads
// well where pictures are blocked. The pictures are in public/email.
import type { CourseLook } from "@/lib/course-look";

export const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://studio.spanway.si").replace(/\/+$/, "");

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export type Theme = {
  /** The top of the email, and the text on it. */
  band: string; onBand: string;
  /** Buttons take these in turn. White text goes on them. */
  buttons: string[];
  /** Links, and small headings on white. */
  deep: string;
  /** Behind the email, and behind boxes in it. */
  page: string; tint: string;
  picture: "bird" | "flying" | "new-year";
};

const INK = "#1c2b4a";
const MUTED = "#53607b";

/** The sky of the home page. */
export const SKY: Theme = { band: "#cbe1ec", onBand: INK, buttons: ["#b8445a", "#2f7d70"], deep: "#8d3141", page: "#eef4f7", tint: "#eaf3f7", picture: "flying" };
export const FESTIVE: Theme = { band: INK, onBand: "#ffffff", buttons: ["#b8445a", "#2f7d70"], deep: "#8d3141", page: "#e9ecf3", tint: "#f7e2e0", picture: "new-year" };
/** The colours that the course has everywhere else in the Studio. */
export const courseTheme = (look: CourseLook): Theme => ({ band: look.band, onBand: "#ffffff", buttons: [look.deep], deep: look.deep, page: look.day, tint: look.day, picture: "bird" });

const FONT = "font-family:Figtree,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;

export const paragraph = (html: string) => `<p style="margin:0 0 16px">${html}</p>`;

export const button = (url: string, label: string, color: string) =>
  `<table ${TABLE} style="margin:4px 0 22px"><tr><td bgcolor="${color}" style="border-radius:10px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 26px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;

/** A box in the email's own light colour. Paragraphs already leave room below them. */
export const box = (html: string, theme: Theme, below = 18) =>
  `<table ${TABLE} width="100%" style="margin:0 0 18px"><tr><td bgcolor="${theme.tint}" style="border-radius:12px;padding:18px 20px ${below}px">${html}</td></tr></table>`;

export type WorkCard = {
  title: string; url: string;
  /** For the leaf of the calendar. */
  weekday: string; day: string; month: string;
  when: string; notes: string[];
  progress?: { done: number; of: number };
};

/** Something that is due: a leaf of a calendar, and what is left to do. */
export function workCard(w: WorkCard, theme: Theme): string {
  const done = w.progress ? Math.round((100 * w.progress.done) / w.progress.of) : 0;
  const cell = (color: string, width: number) => (width ? `<td width="${width}%" height="8" bgcolor="${color}" style="height:8px;font-size:0;line-height:0">&nbsp;</td>` : "");
  const bar = w.progress
    ? `<table ${TABLE} width="100%" style="margin:12px 0 6px;border-radius:4px;overflow:hidden"><tr>${cell(theme.band, done)}${cell("#ffffff", 100 - done)}</tr></table><p style="margin:0;font-size:14px;color:${INK}">${w.progress.done} of ${w.progress.of} solved</p>`
    : "";
  return box(`<table ${TABLE} width="100%"><tr>
<td width="74" valign="top" style="padding:0 18px 0 0"><table ${TABLE} width="74"><tr><td align="center" bgcolor="${theme.band}" style="border-radius:8px 8px 0 0;padding:5px 0;color:${theme.onBand};font-size:14px;line-height:18px;font-weight:700">${escapeHtml(w.weekday)}</td></tr><tr><td align="center" bgcolor="#ffffff" style="border-radius:0 0 8px 8px;padding:6px 0 8px;color:${INK};font-size:14px;line-height:18px"><span style="font-size:30px;line-height:34px;font-weight:700">${escapeHtml(w.day)}</span><br>${escapeHtml(w.month)}</td></tr></table></td>
<td valign="top"><p style="margin:0;font-size:18px;line-height:24px;font-weight:700"><a href="${escapeHtml(w.url)}" style="color:${INK};text-decoration:none">${escapeHtml(w.title)}</a></p>
<p style="margin:2px 0 0;font-weight:700;color:${theme.deep}">${escapeHtml(w.when)}</p>${bar}
${w.notes.map((n) => `<p style="margin:8px 0 0;font-size:15px;line-height:22px">${escapeHtml(n)}</p>`).join("")}</td></tr></table>`, theme);
}

const image = (file: string, width: number, height: number, alt = "", style = "") =>
  `<img src="${siteUrl()}/email/${file}" width="${width}" height="${height}" alt="${alt}" border="0" style="display:block;border:0;${style}">`;

// Both licences ask for these lines wherever the photo is shown.
const credit = (what: string, source: string, who: string, licence: string, terms: string) =>
  `${what}: <a href="${source}" style="color:${MUTED}">${who}</a>, edited, <a href="${terms}" style="color:${MUTED}">${licence}</a>.`;
const BIRD = credit("Bird photo", "https://commons.wikimedia.org/wiki/File:020a_European_bee-eater_flight_aerodynamics_Photo_by_Giles_Laurent.jpg", "Giles Laurent", "CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0/");
const FIREWORKS = credit("Fireworks photo", "https://commons.wikimedia.org/wiki/File:Rio_New_Year_Fireworks.jpg", "Porto Bay Hotels &#38; Resorts", "CC BY 2.0", "https://creativecommons.org/licenses/by/2.0/");

/** The whole email. `content` and `footer` are already HTML; the rest is not.
 *  `preview` is what a mail app shows beside the subject, also on a locked phone. */
export function emailPage({ theme, title, under = "", preview, content, footer }: { theme: Theme; title: string; under?: string; preview: string; content: string; footer: string }): string {
  const { band, onBand, picture } = theme;
  const festive = picture === "new-year";
  const bird = festive ? "" : picture === "flying" ? image("bird-flying.png", 128, 110) : image("bird.png", 148, 58);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(title)}</title>
<!--[if mso]><style>*{font-family:Arial,sans-serif !important}</style><![endif]--></head>
<body style="margin:0;padding:0;background:${theme.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preview)}${"&#847;&zwnj;&nbsp;".repeat(60)}</div>
<table ${TABLE} width="100%" bgcolor="${theme.page}"><tr><td align="center" style="padding:28px 12px">
<!--[if mso]><table ${TABLE} width="600"><tr><td><![endif]-->
<table ${TABLE} width="100%" style="max-width:600px;text-align:left;${FONT};font-size:16px;line-height:25px;color:${INK}">
${festive ? `<tr><td bgcolor="${band}" style="border-radius:18px 18px 0 0;overflow:hidden">${image("new-year.jpg", 600, 270, "New Year fireworks over the sea", `width:100%;height:auto;border-radius:18px 18px 0 0;color:${onBand}`)}</td></tr>` : ""}
<tr><td bgcolor="${band}" style="${festive ? "" : "border-radius:18px 18px 0 0;"}padding:26px 32px 0;color:${onBand}">
<table ${TABLE}><tr><td>${image("logo.png", 40, 40)}</td><td style="padding:0 0 0 11px;font-size:20px;font-weight:700;color:${onBand}">Studio</td></tr></table>
<h1 style="margin:22px 0 0;font-size:30px;line-height:36px;font-weight:800;letter-spacing:-.4px;color:${onBand}">${escapeHtml(title)}</h1>
<table ${TABLE} width="100%"><tr><td valign="top" style="padding:8px 12px 28px 0;font-size:17px;line-height:24px;color:${onBand}">${escapeHtml(under)}</td>${bird ? `<td width="150" align="right" valign="bottom" style="padding:${picture === "flying" ? "0 0 16px" : "14px 0 0"}">${bird}</td>` : ""}</tr></table></td></tr>
<tr><td bgcolor="#ffffff" style="border-radius:0 0 18px 18px;padding:30px 32px 14px">
${content}
</td></tr>
<tr><td style="padding:20px 32px 8px;font-size:13px;line-height:20px;color:${MUTED}">${footer}<br>Studio is made by <a href="https://spanway.si" style="color:${MUTED}">Spanway</a>. ${festive ? FIREWORKS : BIRD}</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}
