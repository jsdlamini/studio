// The words of the reminder emails, and the calendar file. No database here.
import { LOCAL_ZONE } from "@/lib/admin-analytics";
import { bodyHtml, greetingName } from "@/lib/admin-email";
import { courseLook } from "@/lib/course-look";
import { box, button, courseTheme, emailPage, escapeHtml, paragraph, siteUrl, workCard, type Theme, type WorkCard } from "@/lib/email-look";

export type Course = { id: number; code: string; title: string };
/** Exercises to solve, a report to hand in, or a timed test to take. */
export type Due = {
  id: number; title: string; dueAt: string; allowLate: boolean; solved: number; total: number;
  report?: boolean;
  /** Never says how a test is going: that would give the mark away. */
  test?: { opensAt: string | null; minutes: number } | null;
};
/** `body` is the plain version. */
export type Reminder = { subject: string; body: string; action: { url: string; label: string }; title: string; content: (theme: Theme) => string };

const line = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// The server does not know the student's time zone; Studio's classes are in Eswatini.
const local = (at: Date, options: Intl.DateTimeFormatOptions) => at.toLocaleString("en-GB", { timeZone: LOCAL_ZONE, ...options });
const dayKey = (at: Date) => local(at, { year: "numeric", month: "2-digit", day: "2-digit" });

/** "today", "tomorrow" or "", as the calendar has it in Eswatini. */
function nearDay(at: Date, now: Date): string {
  if (dayKey(at) === dayKey(now)) return "today";
  return dayKey(at) === dayKey(new Date(now.getTime() + 86_400_000)) ? "tomorrow" : "";
}

export function deadlineEmail(course: Course, fullName: string, work: Due[], now = new Date()): Reminder {
  const name = greetingName(fullName);
  const tell = (iso: string) => {
    const at = new Date(iso);
    const near = nearDay(at, now);
    const date = local(at, { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
    const time = local(at, { hour: "2-digit", minute: "2-digit" });
    return { short: `${near || `on ${date}`} at ${time}`, long: `${near ? `${near}, ${date},` : `on ${date}`} at ${time}` };
  };
  const when = work.map((w) => tell(w.dueAt));
  const url = `${siteUrl()}/course/${course.id}`;
  const cards: WorkCard[] = [];
  const parts = work.map((w, i) => {
    const at = new Date(w.dueAt);
    const card = { title: line(w.title), url: `${url}/assignment/${w.id}`, weekday: local(at, { weekday: "long" }).slice(0, 3), day: local(at, { day: "numeric" }), month: local(at, { month: "long" }).slice(0, 3) };
    if (w.test) {
      const opens = w.test.opensAt && new Date(w.test.opensAt) > now ? `opens ${tell(w.test.opensAt).long} and ` : "";
      cards.push({ ...card, when: `Closes ${when[i].short}`, notes: [...(opens ? [`It opens ${tell(w.test.opensAt!).long}.`] : []), `You have ${w.test.minutes} minutes once you start. You can’t take it after it closes.`] });
      return `${line(w.title)}, a timed test, ${opens}closes ${when[i].long}. You have ${w.test.minutes} minutes once you start. You can’t take it after it closes.`;
    }
    const done = w.report ? "It is still waiting for you to hand it in." : w.solved ? `You have solved ${w.solved} of its ${w.total} exercises.` : `You have not solved any of its ${w.total === 1 ? "one exercise" : `${w.total} exercises`} yet.`;
    const after = w.allowLate ? "You can still hand in after that, but your work is marked as late." : "You can’t hand in after that.";
    cards.push({ ...card, when: `Due ${when[i].short}`, notes: [...(w.report ? [done] : []), after], progress: w.report || !w.total ? undefined : { done: w.solved, of: w.total } });
    return `${line(w.title)} is due ${when[i].long}. ${done} ${after}`;
  });
  const hello = name ? `Hello ${name},` : "Hello,";
  return {
    title: work.length > 1 ? `${work.length} assignments are due soon` : `${cut(line(work[0].title), 60)} ${work[0].test ? "closes" : "is due"} ${nearDay(new Date(work[0].dueAt), now) || "soon"}`,
    content: (theme) => paragraph(escapeHtml(hello)) + paragraph(work.length > 1 ? "Here is what is still open, with the earliest first." : work[0].test ? "Here is what to know before you start." : "Here is where you are, and how long you have.") + cards.map((c) => workCard(c, theme)).join("\n"),
    subject: `${course.code}: ${work.length === 1 ? `${cut(line(work[0].title), 60)} ${work[0].test ? "closes" : "is due"} ${when[0].short}` : `${work.length} assignments are due soon`}`,
    body: [hello, ...parts].join("\n\n"),
    action: work.length === 1 ? { url: `${url}/assignment/${work[0].id}`, label: work[0].test ? "Open the test" : "Open the assignment" } : { url: `${url}#assignments`, label: "See your assignments" },
  };
}

export function noticeEmail(course: Course, notice: string): Reminder {
  return {
    title: "A new notice for your class",
    content: (theme) => box(bodyHtml(notice.trim(), theme), theme, 2),
    subject: `${course.code}: ${cut(line(notice.trim().split("\n")[0]), 70)}`,
    body: `A new notice in ${line(course.title)} (${course.code}):\n\n${notice.trim()}`,
    action: { url: `${siteUrl()}/course/${course.id}#notices`, label: "Open the course" },
  };
}

/** Everything the mail service needs. `stopToken` is the reader's own. */
export function toMessage(email: Reminder, course: Course, stopToken: string) {
  const stop = `${siteUrl()}/reminders?token=${stopToken}`;
  const theme = courseTheme(courseLook(course));
  const why = `You got this email because you are in ${course.code} on Studio.`;
  return {
    subject: email.subject,
    html: emailPage({
      theme, title: email.title, under: `${line(course.title)}, ${course.code}`,
      preview: line(email.body.split("\n\n").slice(1).join(" ")).slice(0, 140),
      content: email.content(theme) + button(email.action.url, email.action.label, theme.buttons[0]),
      footer: `${escapeHtml(why)} <a href="${escapeHtml(stop)}" style="color:#53607b">Stop these emails</a>.`,
    }),
    text: `${email.body}\n\n${email.action.label}: ${email.action.url}\n\n${why} Stop these emails: ${stop}`,
    // Gmail and others show their own "Unsubscribe" button for these.
    headers: { "List-Unsubscribe": `<${siteUrl()}/api/reminders/stop?token=${stopToken}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

export type CalendarEvent = {
  uid: string; title: string; about: string; url: string; start: Date;
  /** None for a deadline, which is one moment. */
  minutes?: number;
  weekly?: { until: Date | null };
};

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/[;,]/g, "\\$&");

/** Lines hold at most 75 bytes; the rest goes on, after a space. */
function fold(text: string): string {
  const out: string[] = [];
  let current = "", size = 0;
  for (const c of text) {
    const bytes = Buffer.byteLength(c);
    if (size + bytes > 75) { out.push(current); current = " "; size = 1; }
    current += c;
    size += bytes;
  }
  return [...out, current].join("\r\n");
}

/** An iCalendar file (RFC 5545), which every calendar app can follow. */
export function calendarFile(events: CalendarEvent[], now = new Date()): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Spanway//Studio//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Studio", "REFRESH-INTERVAL;VALUE=DURATION:PT4H", "X-PUBLISHED-TTL:PT4H"];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}@studio.spanway.si`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(e.start)}`);
    if (e.minutes) lines.push(`DTEND:${stamp(new Date(e.start.getTime() + e.minutes * 60_000))}`);
    if (e.weekly) lines.push(`RRULE:FREQ=WEEKLY${e.weekly.until ? `;UNTIL=${stamp(e.weekly.until)}` : ""}`);
    lines.push(`SUMMARY:${escapeText(line(e.title))}`, `DESCRIPTION:${escapeText(e.about)}`, `URL:${e.url.replace(/\s/g, "")}`, "END:VEVENT");
  }
  return [...lines, "END:VCALENDAR", ""].map((l) => fold(l)).join("\r\n");
}
