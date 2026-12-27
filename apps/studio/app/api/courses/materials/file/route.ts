import { mkdir, readFile, writeFile } from "node:fs/promises";
import { auth } from "@clerk/nextjs/server";
import { courseAccess, courseFolder, isStaff, materialFile, MAX_FILE_BYTES } from "@/lib/course-teaching";
import { db, ensureMigrated } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

// Shown in the browser. Everything else is downloaded, so a file can never run
// as a page of this site.
const SHOWN: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const ALLOWED = new Set([...Object.keys(SHOWN), "ppt", "pptx", "doc", "docx", "xls", "xlsx", "csv", "txt", "md", "tex", "bib", "zip", "py", "ipynb", "c", "cpp", "h", "hpp", "json"]);
const extension = (name: string) => name.toLowerCase().split(".").pop() ?? "";

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  await ensureMigrated();
  const id = Number(new URL(request.url).searchParams.get("id")) || 0;
  const row = (await db.query(`SELECT course_id, file_name, is_draft FROM wiserfiles_course_materials WHERE id = $1 AND kind = 'file'`, [id])).rows[0];
  const access = row ? await courseAccess(userId, Number(row.course_id)) : null;
  // The same answer for "no such file" and "not yours".
  if (!row || !access || (row.is_draft && !isStaff(access))) return jsonError("File not found.", 404);
  const bytes = await readFile(materialFile(Number(row.course_id), id)).catch(() => null);
  if (!bytes) return jsonError("File not found.", 404);
  const type = SHOWN[extension(row.file_name)];
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": type ?? "application/octet-stream",
      "Content-Disposition": `${type ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  if (Number(request.headers.get("content-length")) > MAX_FILE_BYTES + 100_000) return jsonError("Files can be up to 25 MB.", 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const courseId = Number(form?.get("courseId"));
  if (!form || !(file instanceof File) || !courseId) return jsonError("Choose a file.", 400);
  if ((await courseAccess(userId, courseId)) !== "teacher") return jsonError("Teacher access required.", 403);
  if (!file.size) return jsonError("That file is empty.", 400);
  if (file.size > MAX_FILE_BYTES) return jsonError("Files can be up to 25 MB.", 413);
  const name = file.name.replace(/[/\\\u0000-\u001f]/g, "").slice(-180);
  if (!ALLOWED.has(extension(name))) return jsonError("Share PDF, PowerPoint, Word, Excel, code, image or ZIP files.", 400);
  const title = String(form.get("title") || "").trim().slice(0, 200) || name;
  const saved = await db.query(
    `INSERT INTO wiserfiles_course_materials (course_id, author_id, kind, title, topic, is_draft, file_name, file_size)
     VALUES ($1, $2, 'file', $3, $4, $5, $6, $7) RETURNING id`,
    [courseId, userId, title, String(form.get("topic") || "").trim().slice(0, 80), form.get("isDraft") === "true", name, file.size]
  );
  const id = Number(saved.rows[0].id);
  try {
    await mkdir(courseFolder(courseId), { recursive: true });
    await writeFile(materialFile(courseId, id), Buffer.from(await file.arrayBuffer()));
  } catch (error) {
    console.error("[course file]", error);
    await db.query(`DELETE FROM wiserfiles_course_materials WHERE id = $1`, [id]);
    return jsonError("The file could not be saved. Try again.", 500);
  }
  return Response.json({ ok: true, id });
}
