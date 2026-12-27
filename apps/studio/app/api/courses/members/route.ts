import { auth } from "@clerk/nextjs/server";
import { db, ensureMigrated } from "@/lib/db";
import { parseClassList, readJoinPolicy } from "@/lib/class-list";
import { copyStudents, enrolListedAccounts, importClassList } from "@/lib/course-enrolment";
import { leaveCourseGroups } from "@/lib/groups-store";
import { getEmailsForUsers, isCourseTeacher, resolveUserIdByEmail } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_LIST_BYTES = 500_000;

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

async function requireTeacher(courseId: number) {
  const { userId } = await auth();
  if (!userId) return { error: jsonError("Sign in required.", 401) };
  if (!courseId) return { error: jsonError("courseId is required.", 400) };
  await ensureMigrated();
  if (!(await isCourseTeacher(userId, courseId))) return { error: jsonError("Teacher access required.", 403) };
  const cohort = await db.query(
    `SELECT id, join_policy FROM wiserfiles_cohorts WHERE course_id = $1 ORDER BY id LIMIT 1`,
    [courseId]
  );
  if (!cohort.rows.length) return { error: jsonError("Course not found.", 404) };
  return { userId, courseId, cohortId: Number(cohort.rows[0].id), policy: String(cohort.rows[0].join_policy) };
}

// GET: who is in the class, and who on the class list has not joined yet.
export async function GET(request: Request) {
  const access = await requireTeacher(Number(new URL(request.url).searchParams.get("courseId")));
  if (access.error) return access.error;

  const members = await db.query(
    `SELECT user_id, role, student_id, joined_at FROM wiserfiles_enrollments
     WHERE cohort_id = $1 AND status = 'active'
     ORDER BY CASE role WHEN 'lecturer' THEN 0 WHEN 'assistant' THEN 1 ELSE 2 END, student_id NULLS LAST, joined_at`,
    [access.cohortId]
  );
  const waiting = await db.query(
    `SELECT student_id, email FROM wiserfiles_roster WHERE cohort_id = $1 AND claimed_by IS NULL ORDER BY student_id`,
    [access.cohortId]
  );
  const requests = await db.query(
    `SELECT user_id, student_id, joined_at FROM wiserfiles_enrollments WHERE cohort_id = $1 AND status = 'pending' ORDER BY joined_at`,
    [access.cohortId]
  );
  const people = await getEmailsForUsers([...members.rows, ...requests.rows].map((m) => m.user_id as string));

  return Response.json({
    policy: access.policy,
    members: members.rows.map((m) => ({
      userId: m.user_id,
      role: m.role,
      studentId: m.student_id || "",
      joinedAt: m.joined_at,
      name: people.get(m.user_id)?.name || "",
      email: people.get(m.user_id)?.email || "",
      isSelf: m.user_id === access.userId,
    })),
    requests: requests.rows.map((m) => ({
      userId: m.user_id,
      studentId: m.student_id || "",
      // Something worth a look before letting this person in.
      check: !m.student_id
        ? "No student number"
        : members.rows.some((x) => x.student_id === m.student_id)
          ? "Someone in the course already has this number"
          : requests.rows.some((x) => x.student_id === m.student_id && x.user_id !== m.user_id)
            ? "Another request has the same number"
            : "",
      name: people.get(m.user_id)?.name || "",
      email: people.get(m.user_id)?.email || "",
    })),
    waiting: waiting.rows.map((r) => ({
      key: r.student_id,
      studentId: r.student_id === r.email ? "" : r.student_id,
      email: r.email,
    })),
  });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return jsonError("Invalid payload.", 400);
  const access = await requireTeacher(Number(body.courseId));
  if (access.error) return access.error;
  const { cohortId, userId } = access;

  if (body.action === "import") {
    const text = String(body.text || "");
    if (text.length > MAX_LIST_BYTES) return jsonError("That list is too long. Paste it in parts.", 400);
    const { entries, skipped } = parseClassList(text);
    if (!entries.length) return jsonError("No student numbers or emails found. Put one student on each line.", 400);
    const added = await importClassList(cohortId, entries);
    const enrolled = await enrolListedAccounts(cohortId, entries.map((e) => e.email));
    return Response.json({ added, enrolled, found: entries.length, skipped: skipped.slice(0, 5), skippedCount: skipped.length });
  }

  if (body.action === "set-policy") {
    const policy = readJoinPolicy(body.policy);
    await db.query(`UPDATE wiserfiles_cohorts SET join_policy = $2 WHERE id = $1`, [cohortId, policy]);
    // Anyone may join now, so nobody should be left waiting.
    const waiting = policy === "open"
      ? await db.query(
          `UPDATE wiserfiles_enrollments SET status = 'active', joined_at = NOW()
           WHERE cohort_id = $1 AND status = 'pending' RETURNING user_id`,
          [cohortId]
        )
      : null;
    return Response.json({ policy, accepted: waiting?.rows.length ?? 0 });
  }

  // Requests to join: accept any number at once, or turn one down with a reason
  // that the student sees. They may fix it and ask again; removing a member is
  // what keeps someone out.
  if (body.action === "accept") {
    const ids = Array.isArray(body.userIds) ? body.userIds.map(String).slice(0, 1000) : [];
    const res = await db.query(
      `UPDATE wiserfiles_enrollments SET status = 'active', joined_at = NOW()
       WHERE cohort_id = $1 AND status = 'pending' AND user_id = ANY($2) RETURNING user_id`,
      [cohortId, ids]
    );
    return Response.json({ accepted: res.rows.length });
  }
  if (body.action === "decline") {
    const res = await db.query(
      `UPDATE wiserfiles_enrollments SET status = 'declined', decline_reason = $3
       WHERE cohort_id = $1 AND user_id = $2 AND status = 'pending' RETURNING user_id`,
      [cohortId, String(body.userId || ""), String(body.reason || "").trim().slice(0, 300)]
    );
    return res.rows.length ? Response.json({ ok: true }) : jsonError("That request was already answered.", 409);
  }

  if (body.action === "copy-from") {
    const from = Number(body.fromCourseId);
    if (!from || from === access.courseId) return jsonError("Choose another course.", 400);
    if (!(await isCourseTeacher(userId, from))) return jsonError("You can only copy students from a course you teach.", 403);
    return Response.json({ added: await copyStudents(from, cohortId) });
  }

  if (body.action === "remove-waiting") {
    await db.query(
      `DELETE FROM wiserfiles_roster WHERE cohort_id = $1 AND student_id = $2 AND claimed_by IS NULL`,
      [cohortId, String(body.key || "")]
    );
    return Response.json({ ok: true });
  }

  // Removing keeps the record, so the join link cannot let them back in and
  // their marks survive if it was a mistake.
  if (body.action === "remove-member") {
    const target = String(body.userId || "");
    if (target === userId) return jsonError("You can't remove yourself.", 400);
    const res = await db.query(
      `UPDATE wiserfiles_enrollments SET status = 'removed' WHERE cohort_id = $1 AND user_id = $2 AND status = 'active' RETURNING user_id`,
      [cohortId, target]
    );
    if (!res.rows.length) return jsonError("Student not found.", 404);
    await leaveCourseGroups(target, access.courseId);
    return Response.json({ ok: true });
  }

  // Add someone who already has an account: a co-lecturer, or a student who
  // was removed by mistake.
  if (body.action === "add-by-email") {
    const email = String(body.email || "").trim().toLowerCase();
    const role = body.role === "lecturer" ? "lecturer" : body.role === "assistant" ? "assistant" : "student";
    if (!email.includes("@")) return jsonError("Enter an email address.", 400);
    const target = await resolveUserIdByEmail(email);
    if (!target) return jsonError("Nobody has signed up with that email yet. Ask them to create an account first.", 404);
    if (target === userId) return jsonError("You are already in this course.", 400);
    await db.query(
      `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status) VALUES ($1, $2, $3, 'active')
       ON CONFLICT (user_id, cohort_id) DO UPDATE SET role = EXCLUDED.role, status = 'active'`,
      [target, cohortId, role]
    );
    return Response.json({ ok: true });
  }

  return jsonError("Unknown action.", 400);
}
