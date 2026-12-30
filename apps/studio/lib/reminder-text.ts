// The words of the reminder emails, and the calendar file. No database here.
import { LOCAL_ZONE } from "@/lib/admin-analytics";
import { emailHtml, greetingName } from "@/lib/admin-email";
import { escapeHtml } from "@/lib/email";

export type Course = { id: number; code: string; title: string };
/** Exercises to solve, a report to hand in, or a timed test to take. */
export type Due = {
  id: number; title: string; dueAt: string; allowLate: boolean; solved: number; total: number;
  report?: boolean;
  /** Never says how a test is going: that would give the mark away. */
  test?: { opensAt: string | null; minutes: number } | null;
};
export type Reminder = { subject: string; body: string; action: { url: string; label: string } };

export const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://studio.spanway.si").replace(/\/+$/, "");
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
  const parts = work.map((w, i) => {
    if (w.test) {
      const opens = w.test.opensAt && new Date(w.test.opensAt) > now ? `opens ${tell(w.test.opensAt).long} and ` : "";
      return `${line(w.title)}, a timed test, ${opens}closes ${when[i].long}. You have ${w.test.minutes} minutes once you start. You can’t take it after it closes.`;
    }
    const done = w.report ? "It is still waiting for you to hand it in." : w.solved ? `You have solved ${w.solved} of its ${w.total} exercises.` : `You have not solved any of its ${w.total === 1 ? "one exercise" : `${w.total} exercises`} yet.`;
    const after = w.allowLate ? "You can still hand in after that, but your work is marked as late." : "You can’t hand in after that.";
    return `${line(w.title)} is due ${when[i].long}. ${done} ${after}`;
  });
  const url = `${siteUrl()}/course/${course.id}`;
  return {
    subject: `${course.code}: ${work.length === 1 ? `${cut(line(work[0].title), 60)} ${work[0].test ? "closes" : "is due"} ${when[0].short}` : `${work.length} assignments are due soon`}`,
    body: [name ? `Hello ${name},` : "Hello,", ...parts].join("\n\n"),
    action: work.length === 1 ? { url: `${url}/assignment/${work[0].id}`, label: work[0].test ? "Open the test" : "Open the assignment" } : { url: `${url}#assignments`, label: "See your assignments" },
  };
}

export function noticeEmail(course: Course, notice: string): Reminder {
  return {
    subject: `${course.code}: ${cut(line(notice.trim().split("\n")[0]), 70)}`,
    body: `A new notice in ${line(course.title)} (${course.code}):\n\n${notice.trim()}`,
    action: { url: `${siteUrl()}/course/${course.id}#notices`, label: "Open the course" },
  };
}

/** Everything the mail service needs. `stopToken` is the reader's own. */
export function toMessage(email: Reminder, course: Course, stopToken: string) {
  const stop = `${siteUrl()}/reminders?token=${stopToken}`;
  const why = `You got this email because you are in ${course.code} on Studio.`;
  return {
    subject: email.subject,
    html: emailHtml(email, { action: email.action, footer: `${escapeHtml(why)} <a href="${escapeHtml(stop)}" style="color:#53607b">Stop these emails</a>.` }),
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
