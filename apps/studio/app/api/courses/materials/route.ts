import { rm } from "node:fs/promises";
import { auth } from "@clerk/nextjs/server";
import { noteProblem, webAddress } from "@/lib/course-notes";
import { copyMaterials, courseAccess, isStaff, listMaterials, materialFile, type MaterialKind } from "@/lib/course-teaching";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

const KINDS: MaterialKind[] = ["note", "link", "video", "file"];
const MAX_NOTE = 200_000;

// Members only: outsiders must not learn anything about the course. Students
// get neither drafts nor the answers to quick checks.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const courseId = Number(new URL(request.url).searchParams.get("courseId"));
  if (!courseId) return jsonError("courseId is required.", 400);
  const access = await courseAccess(userId, courseId);
  if (!access) return jsonError("You are not a member of this course.", 403);
  return Response.json({ isTeacher: access === "teacher", materials: await listMaterials(courseId, userId, isStaff(access)) });
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const courseId = Number(body?.courseId);
  if (!body || !courseId) return jsonError("Invalid payload.", 400);
  if ((await courseAccess(userId, courseId)) !== "teacher") return jsonError("Teacher access required.", 403);
  const materialId = Number(body.materialId) || 0;

  if (body.action === "copy-from") {
    const from = Number(body.fromCourseId);
    if (!from || from === courseId) return jsonError("Choose another course.", 400);
    if ((await courseAccess(userId, from)) !== "teacher") return jsonError("You can only copy from a course you teach.", 403);
    return Response.json({ copied: await copyMaterials(from, courseId, userId) });
  }
  if (body.action === "set-draft") {
    await db.query(`UPDATE wiserfiles_course_materials SET is_draft = $3 WHERE id = $1 AND course_id = $2`, [materialId, courseId, body.isDraft === true]);
    return Response.json({ ok: true });
  }
  if (body.action === "delete") {
    const gone = await db.query(`DELETE FROM wiserfiles_course_materials WHERE id = $1 AND course_id = $2 RETURNING kind`, [materialId, courseId]);
    if (!gone.rows.length) return jsonError("Not found.", 404);
    if (gone.rows[0].kind === "file") await rm(materialFile(courseId, materialId), { force: true });
    return Response.json({ ok: true });
  }

  if (body.action !== "create" && body.action !== "update") return jsonError("Unknown action.", 400);
  const kind = (body.kind ?? "note") as MaterialKind;
  // Files arrive through their own upload; here only their name can change.
  if (!KINDS.includes(kind) || (kind === "file" && body.action === "create")) return jsonError("Invalid material kind.", 400);
  const title = String(body.title || "").trim().slice(0, 200);
  const topic = String(body.topic || "").trim().slice(0, 80);
  const isDraft = body.isDraft === true;
  let content = String(body.body ?? "").trim();
  if (!title) return jsonError("Title is required.", 400);
  if (content.length > MAX_NOTE) return jsonError("That note is too long. Split it into two.", 400);
  if (kind === "note") {
    const problem = noteProblem(content);
    if (problem) return jsonError(problem, 400);
  } else if (kind !== "file") {
    const address = webAddress(content);
    if (!address) return jsonError("Paste a full web address, such as https://example.com.", 400);
    content = address;
  }
  const saved = body.action === "create"
    ? await db.query(
        `INSERT INTO wiserfiles_course_materials (course_id, author_id, kind, title, body, topic, is_draft) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [courseId, userId, kind, title, content, topic, isDraft]
      )
    : await db.query(
        `UPDATE wiserfiles_course_materials SET title = $3, body = CASE WHEN kind = 'file' THEN body ELSE $4 END, topic = $5, is_draft = $6, updated_at = NOW()
         WHERE id = $1 AND course_id = $2 AND (kind = 'file') = ($7 = 'file') RETURNING id`,
        [materialId, courseId, title, content, topic, isDraft, kind]
      );
  return saved.rows.length ? Response.json({ ok: true, id: saved.rows[0].id }) : jsonError("Not found.", 404);
}
