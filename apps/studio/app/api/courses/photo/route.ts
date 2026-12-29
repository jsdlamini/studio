import { auth } from "@clerk/nextjs/server";
import { isJpeg, MAX_PHOTO_BYTES, readCoursePhoto, removeCoursePhoto, saveCoursePhoto } from "@/lib/course-photo";
import { courseAccess } from "@/lib/course-teaching";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

const courseIn = (request: Request) => Number(new URL(request.url).searchParams.get("courseId"));

// Members only, with the same answer for "no photo" and "not your course".
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const courseId = courseIn(request);
  const bytes = (await courseAccess(userId, courseId)) ? await readCoursePhoto(courseId) : null;
  if (!bytes) return jsonError("Photo not found.", 404);
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=604800" },
  });
}

// The body is the JPEG itself, already cropped in the browser.
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const courseId = courseIn(request);
  if ((await courseAccess(userId, courseId)) !== "teacher") return jsonError("Teacher access required.", 403);
  if (Number(request.headers.get("content-length")) > MAX_PHOTO_BYTES) return jsonError("That photo is too large.", 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_PHOTO_BYTES) return jsonError("That photo is too large.", 413);
  if (!isJpeg(bytes)) return jsonError("Choose a photo.", 400);
  try {
    return Response.json({ photo: await saveCoursePhoto(courseId, bytes) });
  } catch (error) {
    console.error("[course photo]", error);
    return jsonError("The photo could not be saved. Try again.", 500);
  }
}

export async function DELETE(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const courseId = courseIn(request);
  if ((await courseAccess(userId, courseId)) !== "teacher") return jsonError("Teacher access required.", 403);
  await removeCoursePhoto(courseId);
  return Response.json({ photo: null });
}
