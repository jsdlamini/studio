// Emails the people who can edit a paper about comments they have not seen.
// The words are in lib/comment-email-text.ts, and the clock in lib/reminders.ts.
import { commentEmail, type NewComment } from "@/lib/comment-email-text";
import { db, ensureMigrated } from "@/lib/db";
import { emailReady, sendEmail, type EmailResult } from "@/lib/email";
import { siteUrl } from "@/lib/email-look";
import { getPrefs } from "@/lib/reminders";
import { getEmailsForUsers } from "@/lib/user-roles";

/** Someone reading a paper writes many comments: they go together, once it has
 *  been quiet for so long, or the first has waited for so long. */
export const QUIET_MINUTES = 10;
export const LONGEST_WAIT_MINUTES = 60;
/** Between two emails to one person about one paper. */
export const GAP_MINUTES = 60;
/** A comment that could not go out by then is old news. */
const DAYS = 3;
const MAX_TRIES = 5;

// ── What someone has seen, and wants ──

/** This person has had the comments on screen, up to this one. */
export async function markSeen(projectId: string, userId: string, id: number): Promise<void> {
  await ensureMigrated();
  await db.query(
    `INSERT INTO wiserfiles_comment_emails AS e (project_id, user_id, seen_id) VALUES ($1, $2, $3)
     ON CONFLICT (project_id, user_id) DO UPDATE SET seen_id = EXCLUDED.seen_id WHERE e.seen_id < EXCLUDED.seen_id`,
    [projectId, userId, id]
  );
}

/** Null when Studio can't send any email. */
export async function wantsCommentEmails(userId: string): Promise<boolean | null> {
  if (!emailReady()) return null;
  await ensureMigrated();
  const r = await db.query(`SELECT comment_emails FROM wiserfiles_reminder_prefs WHERE user_id = $1`, [userId]);
  return r.rows[0]?.comment_emails !== false;
}

export async function setCommentEmails(userId: string, on: boolean): Promise<void> {
  await getPrefs(userId);
  await db.query(`UPDATE wiserfiles_reminder_prefs SET comment_emails = $2 WHERE user_id = $1`, [userId, on]);
}

// ── Sending ──

type Job = { projectId: string; userId: string; paper: string; url: string; last: number; before: { id: number; at: Date | null }; comments: NewComment[] };

async function jobs(): Promise<Job[]> {
  const rows = (await db.query(
    `WITH fresh AS (
       SELECT c.id, c.project_id, c.email_at, c.author_name, c.body, c.replacement, c.parent_id, COALESCE(p.quote, c.quote) AS quote,
              m.user_id, m.via_share, COALESCE(e.sent_id, 0) AS sent_id, e.sent_at,
              MAX(c.email_at) OVER w AS newest, MIN(c.email_at) OVER w AS oldest
       FROM wiserfiles_project_comments c
       JOIN wiserfiles_project_members m ON m.project_id = c.project_id AND m.access IN ('owner', 'admin', 'write') AND m.user_id <> c.user_id
       LEFT JOIN wiserfiles_project_comments p ON p.id = c.parent_id
       LEFT JOIN wiserfiles_comment_emails e ON e.project_id = c.project_id AND e.user_id = m.user_id
       WHERE c.email_at > NOW() - INTERVAL '${DAYS} days' AND COALESCE(p.status, c.status) = 'open'
         AND c.id > GREATEST(COALESCE(e.seen_id, 0), COALESCE(e.sent_id, 0))
         AND (e.sent_at IS NULL OR e.sent_at <= NOW() - INTERVAL '${GAP_MINUTES} minutes')
         AND NOT EXISTS (SELECT 1 FROM wiserfiles_reminder_prefs f WHERE f.user_id = m.user_id AND NOT f.comment_emails)
         AND NOT EXISTS (SELECT 1 FROM wiserfiles_bin b WHERE b.kind = 'project' AND b.ref_id = c.project_id AND b.owner_id = m.user_id)
       WINDOW w AS (PARTITION BY c.project_id, m.user_id)
     )
     SELECT f.*, mine.name AS mine, COALESCE(mine.name, s.data->>'name', '') AS paper, s.id AS share_id
     FROM fresh f
     LEFT JOIN wiserfiles_research_projects mine ON mine.id = f.project_id AND mine.user_id = f.user_id
     LEFT JOIN wiserfiles_shared_projects s ON s.id = f.via_share AND s.project_id = f.project_id
     WHERE f.newest <= NOW() - INTERVAL '${QUIET_MINUTES} minutes' OR f.oldest <= NOW() - INTERVAL '${LONGEST_WAIT_MINUTES} minutes'
     ORDER BY f.oldest, f.project_id, f.user_id, f.id`
  )).rows;
  const all = new Map<string, Job>();
  for (const x of rows) {
    const key = `${x.project_id} ${x.user_id}`;
    // Someone who never saved a copy of their own gets in by their link.
    const place = x.mine === null && x.share_id ? `share=${encodeURIComponent(x.share_id)}` : `view=editor&project=${encodeURIComponent(x.project_id)}`;
    const job = all.get(key) ?? {
      projectId: String(x.project_id), userId: String(x.user_id), paper: String(x.paper), url: `${siteUrl()}/research-studio?${place}&comments=open`,
      last: 0, before: { id: Number(x.sent_id), at: x.sent_at as Date | null }, comments: [],
    };
    job.last = Number(x.id);
    job.comments.push({ author: String(x.author_name), reply: x.parent_id !== null, quote: String(x.quote), body: String(x.body), replacement: x.replacement === null ? null : String(x.replacement) });
    all.set(key, job);
  }
  return [...all.values()];
}

/** Marks the email as sent before sending it, so that two rounds at once can't both send it. */
async function claim(job: Job): Promise<boolean> {
  const r = await db.query(
    `INSERT INTO wiserfiles_comment_emails AS e (project_id, user_id, sent_id, sent_at) VALUES ($1, $2, $3, NOW())
     ON CONFLICT (project_id, user_id) DO UPDATE SET sent_id = EXCLUDED.sent_id, sent_at = NOW()
     WHERE GREATEST(e.sent_id, e.seen_id) < EXCLUDED.sent_id RETURNING 1`,
    [job.projectId, job.userId, job.last]
  );
  return r.rows.length > 0;
}

/** After the last try these comments are given up on, and later ones start afresh. */
const release = (job: Job, countTry: boolean) =>
  db.query(
    `UPDATE wiserfiles_comment_emails SET
       sent_id = CASE WHEN tries + $5 >= ${MAX_TRIES} THEN sent_id ELSE $3 END,
       tries = CASE WHEN tries + $5 >= ${MAX_TRIES} THEN 0 ELSE tries + $5 END, sent_at = $4
     WHERE project_id = $1 AND user_id = $2`,
    [job.projectId, job.userId, job.before.id, job.before.at, countTry ? 1 : 0]
  );

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves to how many went out, and whether the mail service stopped it. */
export async function sendCommentEmails(send: typeof sendEmail = sendEmail, gapMs = 250): Promise<{ sent: number; stopped: boolean }> {
  await ensureMigrated();
  const todo = await jobs();
  let sent = 0;
  if (!todo.length) return { sent, stopped: false };
  const people = await getEmailsForUsers([...new Set(todo.map((j) => j.userId))]);
  // No names at all: the accounts service is down. Nobody loses a try for that.
  if (!people.size) return { sent, stopped: false };
  for (const job of todo) {
    if (!(await claim(job))) continue;
    const person = people.get(job.userId);
    let result: EmailResult = { ok: false, detail: "No email address." };
    try {
      if (person?.email) {
        const { stopToken } = await getPrefs(job.userId);
        result = await send({ to: person.email, key: `comments-${job.projectId}-${job.userId}-${job.last}`, ...commentEmail({ ...job, fullName: person.name, stopToken }) });
      }
    } catch (error) {
      result = { ok: false, detail: error instanceof Error ? error.message : "Not sent." };
    }
    if (result.ok) {
      sent += 1;
      await db.query(`UPDATE wiserfiles_comment_emails SET tries = 0 WHERE project_id = $1 AND user_id = $2`, [job.projectId, job.userId]);
      await pause(gapMs);
      continue;
    }
    console.error(`[comment-emails] not sent. ${result.detail}`);
    await release(job, !result.later);
    if (result.later) return { sent, stopped: true };
  }
  return { sent, stopped: false };
}
