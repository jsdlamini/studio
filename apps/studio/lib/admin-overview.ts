// The admin's front page: what needs someone's attention, every course that is
// running, and whether the services behind the Studio answer.
import { LOCAL_ZONE, STUDIO_EVENTS } from "@/lib/admin-analytics";
import { courseState, type CourseState } from "@/lib/course-period";
import { db, ensureMigrated } from "@/lib/db";
import { emailReady } from "@/lib/email";
import { listMultiJoinMembers } from "@/lib/groups-store";
import { getEmailsForUsers } from "@/lib/user-roles";

export type OverviewCourse = {
  id: number; code: string; title: string; period: string; opensAt: string | null; closesAt: string | null; state: CourseState;
  lecturer: string; students: number; activeStudents: number;
  joinRequests: number; groupRequests: number; questions: number;
  /** When the longest wait of the three began. */
  waitingSince: string | null;
};
/** `ok` null: there is a key for it, but only using it would show if it works. */
export type SystemCheck = { name: string; ok: boolean | null; detail: string };
export type Attention = { key: string; text: string; detail: string; href: string; urgent?: boolean };
export type Overview = {
  courses: OverviewCourse[];
  numbers: { activePeople: number; activeBefore: number; students: number; openCourses: number; pdfs: number; pdfsFailed: number };
  lowRatings: number; inTwoGroups: number;
};

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export async function getOverview(): Promise<Overview> {
  await ensureMigrated();
  const [courses, people, pdfs, ratings, doubles] = await Promise.all([
    db.query(
      `WITH active AS (SELECT DISTINCT user_id FROM ${STUDIO_EVENTS} WHERE created_at > NOW() - INTERVAL '7 days' AND user_id <> 'guest'),
            members AS (
              SELECT c.course_id, e.user_id, e.status, e.role, e.joined_at
              FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id WHERE c.course_id IS NOT NULL),
            enrolled AS (
              SELECT course_id,
                     COUNT(DISTINCT user_id) FILTER (WHERE status = 'active' AND role = 'student')::int AS students,
                     COUNT(DISTINCT user_id) FILTER (WHERE status = 'active' AND role = 'student' AND user_id IN (SELECT user_id FROM active))::int AS active_students,
                     COUNT(DISTINCT user_id) FILTER (WHERE status = 'pending')::int AS join_requests,
                     MIN(joined_at) FILTER (WHERE status = 'pending') AS since
              FROM members GROUP BY course_id),
            moves AS (SELECT course_id, COUNT(*)::int AS n, MIN(created_at) AS since FROM wiserfiles_group_requests WHERE status = 'pending' GROUP BY course_id),
            asked AS (SELECT course_id, COUNT(*)::int AS n, MIN(created_at) AS since FROM wiserfiles_course_questions WHERE answer = '' GROUP BY course_id)
       SELECT co.id, co.code, co.title, co.period, co.opens_at, co.closes_at, co.owner_id,
              COALESCE(en.students, 0) AS students, COALESCE(en.active_students, 0) AS active_students,
              COALESCE(en.join_requests, 0) AS join_requests, COALESCE(m.n, 0) AS group_requests, COALESCE(q.n, 0) AS questions,
              LEAST(en.since, m.since, q.since) AS since
       FROM wiserfiles_courses co
       LEFT JOIN enrolled en ON en.course_id = co.id LEFT JOIN moves m ON m.course_id = co.id LEFT JOIN asked q ON q.course_id = co.id
       ORDER BY (co.closes_at IS NOT NULL AND co.closes_at <= NOW()), (co.opens_at IS NOT NULL AND co.opens_at > NOW()), co.code, co.id DESC`
    ),
    db.query(
      `SELECT COUNT(DISTINCT user_id) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int AS now,
              COUNT(DISTINCT user_id) FILTER (WHERE created_at <= NOW() - INTERVAL '7 days')::int AS before
       FROM ${STUDIO_EVENTS} WHERE created_at > NOW() - INTERVAL '14 days' AND user_id <> 'guest'`
    ),
    db.query(
      `SELECT COUNT(*) FILTER (WHERE event = 'compile')::int AS made, COUNT(*) FILTER (WHERE event = 'compile-failed')::int AS failed
       FROM ${STUDIO_EVENTS} WHERE created_at > NOW() - INTERVAL '7 days' AND detail = 'latex' AND event IN ('compile', 'compile-failed')`
    ),
    db.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_feedback WHERE rating <= 2 AND created_at > NOW() - INTERVAL '7 days'`),
    listMultiJoinMembers(),
  ]);

  const owners = await getEmailsForUsers([...new Set(courses.rows.map((c) => String(c.owner_id)))]);
  const list: OverviewCourse[] = courses.rows.map((c) => {
    const dates = { opensAt: iso(c.opens_at), closesAt: iso(c.closes_at) };
    const owner = owners.get(c.owner_id);
    return {
      id: Number(c.id), code: c.code, title: c.title, period: c.period, ...dates, state: courseState(dates),
      lecturer: owner?.name || owner?.email || "", students: c.students, activeStudents: c.active_students,
      joinRequests: c.join_requests, groupRequests: c.group_requests, questions: c.questions, waitingSince: iso(c.since),
    };
  });
  const open = list.filter((c) => c.state === "open").map((c) => c.id);
  // A student in three courses is one student.
  const students = await db.query(
    `SELECT COUNT(DISTINCT e.user_id)::int AS n FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
     WHERE c.course_id = ANY($1::int[]) AND e.status = 'active' AND e.role = 'student'`, [open]
  );
  return {
    courses: list,
    numbers: {
      activePeople: people.rows[0].now, activeBefore: people.rows[0].before, students: students.rows[0].n, openCourses: open.length,
      pdfs: pdfs.rows[0].made, pdfsFailed: pdfs.rows[0].failed,
    },
    lowRatings: ratings.rows[0].n,
    inTwoGroups: doubles.length,
  };
}

/** Asks the code runner for a page it does not have. "Not found" proves that it
 *  is up and that it accepts our token, without running anything. */
async function codeRunner(): Promise<SystemCheck> {
  const name = "Code and PDF maker";
  try {
    const res = await fetch(`${process.env.SANDBOX_URL || "http://sandbox:3100"}/ping`, {
      method: "POST",
      headers: process.env.SANDBOX_TOKEN ? { "X-Sandbox-Token": process.env.SANDBOX_TOKEN } : {},
      signal: AbortSignal.timeout(4000),
    });
    if (res.status === 401) return { name, ok: false, detail: "It refuses our SANDBOX_TOKEN" };
    return res.status === 404 || res.ok ? { name, ok: true, detail: "Answering" } : { name, ok: false, detail: `Gives error ${res.status}` };
  } catch {
    return { name, ok: false, detail: "Not answering" };
  }
}

async function database(): Promise<SystemCheck> {
  const started = Date.now();
  await db.query("SELECT 1");
  return { name: "Database", ok: true, detail: `Answers in ${Date.now() - started} ms` };
}

const keyed = (name: string, set: boolean, key: string): SystemCheck =>
  set ? { name, ok: null, detail: "Set up" } : { name, ok: false, detail: `${key} is missing` };

export async function systemChecks(): Promise<SystemCheck[]> {
  return [
    ...(await Promise.all([database(), codeRunner()])),
    keyed("Email", emailReady(), "RESEND_API_KEY"),
    keyed("AI help", Boolean(process.env.DEEPSEEK_API_KEY), "DEEPSEEK_API_KEY"),
  ];
}

const DAY = 86_400_000;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const waitedFor = (since: string, now: number) => {
  const days = Math.floor((now - Date.parse(since)) / DAY);
  return days < 1 ? "since today" : `for ${count(days, "day")}`;
};

/** What to look at first. A course that has closed asks nothing of anyone. */
export function attention(o: Overview, checks: SystemCheck[], now = Date.now()): Attention[] {
  const items: Attention[] = checks
    .filter((c) => c.ok === false)
    .map((c) => ({ key: `check:${c.name}`, text: `${c.name} is not working`, detail: c.detail, href: "#system", urgent: true }));

  const waiting = o.courses.filter((c) => c.state !== "closed" && c.waitingSince);
  waiting.sort((a, b) => Date.parse(a.waitingSince!) - Date.parse(b.waitingSince!));
  for (const c of waiting) {
    const parts = [
      c.joinRequests ? `${count(c.joinRequests, "request")} to join` : "",
      c.groupRequests ? `${count(c.groupRequests, "request")} for a group` : "",
      c.questions ? `${count(c.questions, "question")} without an answer` : "",
    ].filter(Boolean);
    items.push({
      key: `course:${c.id}`, text: `${c.code}: ${parts.join(", ")}`,
      detail: `Waiting ${waitedFor(c.waitingSince!, now)}${c.lecturer ? `. Lecturer: ${c.lecturer}` : ""}`, href: `/course/${c.id}`,
    });
  }

  for (const c of o.courses) {
    const left = c.state === "open" && c.closesAt ? Date.parse(c.closesAt) - now : Infinity;
    if (left > 7 * DAY) continue;
    const day = new Date(c.closesAt!).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: LOCAL_ZONE });
    items.push({ key: `closing:${c.id}`, text: `${c.code} closes on ${day}`, detail: "Students can't hand in work after that", href: `/course/${c.id}` });
  }

  const { pdfs, pdfsFailed } = o.numbers;
  if (pdfsFailed >= 10 && pdfsFailed / (pdfs + pdfsFailed) >= 0.3) {
    items.push({ key: "pdfs", text: `${Math.round((100 * pdfsFailed) / (pdfs + pdfsFailed))}% of PDFs failed this week`, detail: `${pdfsFailed} of ${pdfs + pdfsFailed} tries`, href: "?tab=people#latex" });
  }
  if (o.lowRatings) items.push({ key: "ratings", text: `${count(o.lowRatings, "low rating")} this week`, detail: "One or two stars out of five", href: "?tab=usage#feedback" });
  if (o.inTwoGroups) items.push({ key: "groups", text: `${count(o.inTwoGroups, "student is", "students are")} in more than one group`, detail: "In the same course", href: "?tab=people#groups" });
  return items;
}
