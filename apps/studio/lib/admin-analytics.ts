// The numbers behind the admin dashboard's Usage page. Everything covers the
// days that were asked for, counted in local time.
import { db, ensureMigrated } from "@/lib/db";
import { getEmailsForUsers } from "@/lib/user-roles";

/** UTC+2 all year. The server itself runs on UTC. */
export const LOCAL_ZONE = "Africa/Mbabane";
export const RANGES = [15, 30, 90];

/** The PDF tools were once part of this app and recorded into the same table
 *  under their own names. They have left the Studio, so their rows are kept but
 *  never counted. Use this in place of the table in every report. */
export const STUDIO_EVENTS = `(SELECT * FROM wiserfiles_analytics
  WHERE tool IS NULL OR tool IN ('home', 'research-studio')) studio_events`;

const LOCAL = `(created_at AT TIME ZONE '${LOCAL_ZONE}')`;
const TODAY = `DATE_TRUNC('day', NOW() AT TIME ZONE '${LOCAL_ZONE}')`;
/** From the start of the first day, so that every day shown is a whole one. */
const IN_RANGE = `created_at >= (${TODAY} - ($1::int - 1) * INTERVAL '1 day') AT TIME ZONE '${LOCAL_ZONE}'`;
/** A campus shares one address, so people who are signed in count one by one. */
const VISITOR = `COALESCE(NULLIF(user_id, 'guest'), ip_hash)`;
const VIEW = `event = 'pageview'`;
const PAGE = `CASE
  WHEN path = '/' OR path LIKE '/research-studio%' THEN 'Home, projects and editor'
  WHEN path LIKE '/course/%/assignment/%' THEN 'Assignments'
  WHEN path LIKE '/course/%' THEN 'Course pages'
  WHEN path LIKE '/contest/%' THEN 'Contests'
  WHEN path LIKE '/join%' THEN 'Joining a course'
  WHEN path = '/stamps' THEN 'Stamps'
  ELSE path END`;

const rows = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows;

export type Activity = {
  event: string; detail: string | null; path: string | null; user_id: string | null; ip_hash: string | null;
  country: string | null; duration_ms: number | null; created_at: string; name: string;
};
const ACTIVITY = `event, detail, path, user_id, ip_hash, country, duration_ms, created_at`;

async function withNames<T extends { user_id: string | null }>(list: T[]): Promise<(T & { name: string })[]> {
  const ids = [...new Set(list.flatMap((e) => (e.user_id && e.user_id !== "guest" ? [e.user_id] : [])))];
  const people = ids.length ? await getEmailsForUsers(ids) : new Map<string, { name: string; email: string }>();
  return list.map((e) => {
    const p = people.get(e.user_id ?? "");
    return { ...e, name: p?.name ? `${p.name}${p.email ? ` (${p.email})` : ""}` : (p?.email ?? "") };
  });
}

/** Signed-in people seen in the last five minutes. */
export async function onlineNow() {
  await ensureMigrated();
  return withNames(await rows(
    `SELECT user_id, MAX(created_at) AS last_seen FROM ${STUDIO_EVENTS}
     WHERE created_at > NOW() - INTERVAL '5 minutes' AND user_id <> 'guest'
     GROUP BY user_id ORDER BY last_seen DESC LIMIT 50`
  ) as { user_id: string; last_seen: string }[]);
}

export async function activityOn(day: string) {
  await ensureMigrated();
  const [events, summary] = await Promise.all([
    rows(`SELECT ${ACTIVITY} FROM ${STUDIO_EVENTS} WHERE DATE${LOCAL} = $1 ORDER BY created_at DESC LIMIT 300`, [day]),
    rows(`SELECT event, COUNT(*)::int AS count FROM ${STUDIO_EVENTS} WHERE DATE${LOCAL} = $1 GROUP BY event ORDER BY count DESC`, [day]),
  ]);
  return { events: (await withNames(events)) as Activity[], summary };
}

export async function activityFrom(country: string, days: number) {
  await ensureMigrated();
  return (await withNames(await rows(
    `SELECT ${ACTIVITY} FROM ${STUDIO_EVENTS} WHERE ${IN_RANGE} AND country = $2 ORDER BY created_at DESC LIMIT 300`,
    [days, country]
  ))) as Activity[];
}

export async function usageReport(days: number) {
  await ensureMigrated();
  const [totals, returning, earlier, daily, hourly, pages, referrers, countries, events, retention, recent] = await Promise.all([
    rows(`SELECT COUNT(*)::int AS views, COUNT(DISTINCT ${VISITOR})::int AS visitors FROM ${STUDIO_EVENTS} WHERE ${VIEW} AND ${IN_RANGE}`, [days]),
    rows(
      `SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM ${STUDIO_EVENTS} WHERE ${VIEW} AND ${IN_RANGE}
       GROUP BY ${VISITOR} HAVING COUNT(DISTINCT DATE${LOCAL}) > 1) again`, [days]),
    // The same number of days just before, up to the same time of day.
    rows(
      `SELECT COUNT(*)::int AS views FROM ${STUDIO_EVENTS} WHERE ${VIEW}
       AND created_at >= (${TODAY} - (2 * $1::int - 1) * INTERVAL '1 day') AT TIME ZONE '${LOCAL_ZONE}'
       AND created_at < NOW() - $1::int * INTERVAL '1 day'`, [days]),
    rows(
      `SELECT TO_CHAR(d, 'YYYY-MM-DD') AS date, COALESCE(n.views, 0)::int AS count, COALESCE(n.visitors, 0)::int AS visitors
       FROM GENERATE_SERIES(${TODAY} - ($1::int - 1) * INTERVAL '1 day', ${TODAY}, INTERVAL '1 day') d
       LEFT JOIN (SELECT DATE${LOCAL} AS day, COUNT(*) AS views, COUNT(DISTINCT ${VISITOR}) AS visitors
                  FROM ${STUDIO_EVENTS} WHERE ${VIEW} AND ${IN_RANGE} GROUP BY 1) n ON n.day = d::date
       ORDER BY d`, [days]),
    rows(`SELECT EXTRACT(HOUR FROM ${LOCAL})::int AS hour, COUNT(*)::int AS count FROM ${STUDIO_EVENTS} WHERE ${VIEW} AND ${IN_RANGE} GROUP BY 1 ORDER BY 1`, [days]),
    rows(`SELECT ${PAGE} AS page, COUNT(*)::int AS count FROM ${STUDIO_EVENTS} WHERE ${VIEW} AND ${IN_RANGE} AND path IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, [days]),
    rows(`SELECT referrer, COUNT(*)::int AS count FROM ${STUDIO_EVENTS} WHERE ${VIEW} AND ${IN_RANGE} AND referrer <> 'direct' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, [days]),
    rows(`SELECT country, COUNT(DISTINCT ${VISITOR})::int AS count FROM ${STUDIO_EVENTS} WHERE ${VIEW} AND ${IN_RANGE} AND country IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 15`, [days]),
    rows(`SELECT event, COUNT(*)::int AS count FROM ${STUDIO_EVENTS} WHERE NOT ${VIEW} AND ${IN_RANGE} GROUP BY 1 ORDER BY 2 DESC LIMIT 20`, [days]),
    // This week is left out: nobody can have come back the week after it yet.
    rows(
      `WITH weekly AS (SELECT DISTINCT DATE_TRUNC('week', ${LOCAL}) AS week, ${VISITOR} AS who FROM ${STUDIO_EVENTS}
                       WHERE ${VIEW} AND created_at > NOW() - INTERVAL '9 weeks')
       SELECT TO_CHAR(a.week, 'YYYY-MM-DD') AS week, COUNT(*)::int AS visitors, COUNT(b.who)::int AS returned,
              a.week = DATE_TRUNC('week', ${TODAY}) - INTERVAL '1 week' AS "soFar"
       FROM weekly a LEFT JOIN weekly b ON b.who = a.who AND b.week = a.week + INTERVAL '1 week'
       WHERE a.week < DATE_TRUNC('week', ${TODAY}) AND a.week >= DATE_TRUNC('week', ${TODAY}) - INTERVAL '8 weeks'
       GROUP BY a.week ORDER BY a.week DESC`),
    rows(`SELECT ${ACTIVITY} FROM ${STUDIO_EVENTS} ORDER BY created_at DESC LIMIT 50`),
  ]);
  return {
    days,
    totalPageviews: Number(totals[0].views),
    uniqueVisitors: Number(totals[0].visitors),
    returningVisitors: Number(returning[0].n),
    earlierPageviews: Number(earlier[0].views),
    daily: daily as { date: string; count: number; visitors: number }[],
    hourly: hourly as { hour: number; count: number }[],
    pages: pages as { page: string; count: number }[],
    referrers: referrers as { referrer: string; count: number }[],
    countries: countries as { country: string; count: number }[],
    events: events as { event: string; count: number }[],
    retention: retention as { week: string; visitors: number; returned: number; soFar: boolean }[],
    recentEvents: (await withNames(recent)) as Activity[],
  };
}
export type UsageReport = Awaited<ReturnType<typeof usageReport>>;

/** Anyone can send us a page address or a referrer, so a value that a
 *  spreadsheet would run as a formula is turned into plain text. */
export function csvCell(value: unknown): string {
  const s = value == null ? "" : String(value);
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function usageCsv(r: UsageReport): string {
  const table = (title: string, head: string[], body: unknown[][]) => [[title], head, ...body, []];
  const lines = [
    ...table(`Last ${r.days} days`, ["Measure", "Value"], [
      ["Pages opened", r.totalPageviews], ["Visitors", r.uniqueVisitors],
      ["Came back on another day", r.returningVisitors], [`Pages opened in the ${r.days} days before`, r.earlierPageviews],
    ]),
    ...table("Each day", ["Date", "Pages opened", "Visitors"], r.daily.map((d) => [d.date, d.count, d.visitors])),
    ...table("Pages", ["Page", "Times opened"], r.pages.map((p) => [p.page, p.count])),
    ...table("What people did", ["Action", "Times"], r.events.map((e) => [e.event, e.count])),
    ...table("Where they came from", ["Website", "Pages opened"], r.referrers.map((x) => [x.referrer, x.count])),
    ...table("Countries", ["Country", "Visitors"], r.countries.map((c) => [c.country, c.count])),
    ...table("Time of day", ["Hour", "Pages opened"], r.hourly.map((h) => [h.hour, h.count])),
  ];
  // The mark at the start tells Excel that this is UTF-8.
  return "\uFEFF" + lines.map((cells) => cells.map(csvCell).join(",")).join("\n");
}

export type LatexUser = {
  user_id: string; name: string; email: string;
  compiles: number; failed: number; projects: number; lastSeen: string;
};

/** Everyone who has a project or has tried to make a PDF. */
export async function latexUsers(): Promise<LatexUser[]> {
  await ensureMigrated();
  const list = await rows(
    `WITH pdfs AS (SELECT user_id, COUNT(*) FILTER (WHERE event = 'compile')::int AS compiles,
                          COUNT(*) FILTER (WHERE event = 'compile-failed')::int AS failed, MAX(created_at) AS last_at
                   FROM ${STUDIO_EVENTS} WHERE event IN ('compile', 'compile-failed') AND detail = 'latex' AND user_id <> 'guest' GROUP BY user_id),
          owned AS (SELECT user_id, COUNT(*)::int AS projects, MAX(updated_at) AS last_at FROM wiserfiles_research_projects WHERE user_id <> 'guest' GROUP BY user_id)
     SELECT user_id, COALESCE(p.compiles, 0) AS compiles, COALESCE(p.failed, 0) AS failed, COALESCE(o.projects, 0) AS projects,
            GREATEST(p.last_at, o.last_at) AS "lastSeen"
     FROM pdfs p FULL JOIN owned o USING (user_id) ORDER BY "lastSeen" DESC`
  );
  const people = list.length ? await getEmailsForUsers(list.map((r) => r.user_id)) : new Map<string, { name: string; email: string }>();
  return list.map((r) => ({ ...r, name: people.get(r.user_id)?.name ?? "", email: people.get(r.user_id)?.email ?? "" })) as LatexUser[];
}
