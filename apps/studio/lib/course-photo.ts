// A course's own photo: one JPEG beside the course's files. photo_at on the
// course says it has one, and changes with every new photo.
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { courseFolder } from "@/lib/course-teaching";
import { db } from "@/lib/db";

export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

const photoFile = (courseId: number) => join(courseFolder(courseId), "cover");

export const isJpeg = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/** Where the browser gets the photo. A new photo has a new address, so a kept copy is never out of date. */
export function photoAddress(courseId: number, photoAt: Date | string | null | undefined): string | null {
  return photoAt ? `/api/courses/photo?courseId=${courseId}&v=${new Date(photoAt).getTime()}` : null;
}

export const readCoursePhoto = (courseId: number) => readFile(photoFile(courseId)).catch(() => null);

async function markPhoto(courseId: number): Promise<string | null> {
  const r = await db.query(`UPDATE wiserfiles_courses SET photo_at = clock_timestamp() WHERE id = $1 RETURNING photo_at`, [courseId]);
  return photoAddress(courseId, r.rows[0]?.photo_at);
}

export async function saveCoursePhoto(courseId: number, bytes: Uint8Array): Promise<string | null> {
  await mkdir(courseFolder(courseId), { recursive: true });
  // Swapped in whole, so nobody is ever sent half a photo.
  const incoming = `${photoFile(courseId)}.${process.pid}.${Date.now()}`;
  try {
    await writeFile(incoming, bytes);
    await rename(incoming, photoFile(courseId));
  } catch (error) {
    await rm(incoming, { force: true });
    throw error;
  }
  return markPhoto(courseId);
}

export async function removeCoursePhoto(courseId: number): Promise<void> {
  await db.query(`UPDATE wiserfiles_courses SET photo_at = NULL WHERE id = $1`, [courseId]);
  await rm(photoFile(courseId), { force: true });
}

/** Gives a course the same photo as another. False when there is none to copy. */
export async function copyCoursePhoto(fromCourseId: number, toCourseId: number): Promise<boolean> {
  const from = await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 AND photo_at IS NOT NULL`, [fromCourseId]);
  if (!from.rows.length) return false;
  await mkdir(courseFolder(toCourseId), { recursive: true });
  const copied = await copyFile(photoFile(fromCourseId), photoFile(toCourseId)).then(() => true, () => false);
  if (copied) await markPhoto(toCourseId);
  return copied;
}
