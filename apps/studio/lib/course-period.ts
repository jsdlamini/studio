// When a course runs. A course is always open, or open for one cycle: any two
// dates, a week or a year apart. Each new cycle is a new course with its own
// students, groups and marks (see course-period-store).
export type CourseState = "upcoming" | "open" | "closed";
export type CourseDates = { opensAt: string | null; /** Null: no last day. */ closesAt: string | null };
export type Period = CourseDates & { name: string };
export type CourseTiming = Period & { state: CourseState };

export function courseState({ opensAt, closesAt }: CourseDates, now = Date.now()): CourseState {
  if (closesAt && now >= Date.parse(closesAt)) return "closed";
  return opensAt && now < Date.parse(opensAt) ? "upcoming" : "open";
}

// ── Days, as a date field holds them: "2027-01-11" ──
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
export const dayValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** UTC, so counting days never trips over a clock change. */
const count = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY;
const uncount = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
export const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(count(day));
export const daysBetween = (from: string, to: string) => count(to) - count(from);
export const addDays = (day: string, n: number) => uncount(count(day) + n);

/** How far due dates move for a new cycle: as far as its first day did. Across
 *  a month or more that is a whole number of weeks, so Friday work stays due
 *  on a Friday. */
export function daysToMove(from: string, to: string): number {
  const days = daysBetween(from, to);
  return Math.abs(days) < 28 ? days : Math.round(days / 7) * 7;
}

/** The last day of a cycle of some months: 11 Jan and 2 months end on 10 Mar. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const lastOfMonth = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastOfMonth)));
  return d > lastOfMonth ? end.toISOString().slice(0, 10) : addDays(end.toISOString().slice(0, 10), -1);
}

/** "11 to 17 Jan 2027", "Jan to May 2027" or "Aug 2027 to May 2028". */
export function cycleName(first: string, last: string): string {
  if (!isDay(first) || !isDay(last) || last < first) return "";
  const part = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
  const short = daysBetween(first, last) < 45;
  const day: Intl.DateTimeFormatOptions = short ? { day: "numeric", month: "short" } : { month: "short" };
  const end = part(last, { ...day, year: "numeric" });
  if (first.slice(0, 4) !== last.slice(0, 4)) return `${part(first, { ...day, year: "numeric" })} to ${end}`;
  if (first === last) return end;
  return `${short && first.slice(0, 7) === last.slice(0, 7) ? Number(first.slice(8)) : part(first, day)} to ${end}`;
}

/** What the lecturer is filling in. Without a last day it is always open. */
export type PeriodDraft = { always: boolean; first: string; last: string; name: string };

export function draftOf(p: Period): PeriodDraft {
  return { always: !p.closesAt, first: p.opensAt ? dayValue(new Date(p.opensAt)) : "", last: p.closesAt ? dayValue(new Date(p.closesAt)) : "", name: p.name };
}

/** The next cycle: just as long, from the day after the last one, or tomorrow. */
export function nextCycle(from: Period, now = new Date()): PeriodDraft {
  const tomorrow = addDays(dayValue(now), 1);
  const was = draftOf(from);
  const first = was.last && was.last >= dayValue(now) ? addDays(was.last, 1) : tomorrow;
  const last = was.first && was.last ? addDays(first, daysBetween(was.first, was.last)) : "";
  return { always: false, first, last, name: cycleName(first, last) };
}

/** What the server is sent, in the lecturer's time zone. The last day counts in full. */
export function periodPayload(d: PeriodDraft): Period {
  const at = (day: string, time: string) => (isDay(day) ? new Date(`${day}T${time}`).toISOString() : null);
  return { name: d.name.trim(), opensAt: at(d.first, "00:00:00"), closesAt: d.always ? null : at(d.last, "23:59:59") };
}

export function draftProblem(d: PeriodDraft): string {
  if (d.always) return "";
  if (!isDay(d.first) || !isDay(d.last)) return "Choose the first and the last day.";
  return d.last < d.first ? "The last day is before the first day." : "";
}

/** Reads dates sent by the browser, or says what is wrong with them. */
export function readPeriod(value: unknown): Period | string {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const time = (x: unknown) => (x ? Date.parse(String(x)) : null);
  const [opens, closes] = [time(v.opensAt), time(v.closesAt)];
  if (Number.isNaN(opens) || Number.isNaN(closes)) return "One of the dates can't be read.";
  if (closes !== null && opens === null) return "Choose the first day.";
  if (closes !== null && closes <= opens!) return "The last day is before the first day.";
  const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
  return { name: String(v.name ?? "").trim().slice(0, 40), opensAt: iso(opens), closesAt: iso(closes) };
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** "Open until 31 May 2027", in the reader's own time zone. */
export function describeState(dates: CourseDates, now = Date.now()): string {
  const state = courseState(dates, now);
  if (state === "upcoming") return `Opens ${day(dates.opensAt!)}`;
  if (state === "closed") return `Closed ${day(dates.closesAt!)}`;
  return dates.closesAt ? `Open until ${day(dates.closesAt)}` : "Always open";
}
