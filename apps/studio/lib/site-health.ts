// What the outside watcher (scripts/watch-site.mjs) asks: is the database
// answering, and is the nightly backup up to date? The answer is public, so it
// holds states only, never an error message.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";

export type BackupState = "ok" | "starting" | "late" | "none";

const HOUR = 3600;
// A night, plus time for a slow backup and a few retries.
const LATE_AFTER = 30 * HOUR;
const FIRST_BACKUP_WITHIN = 2 * HOUR;

/** Times are in seconds; null means the backup service never wrote it. */
export function backupState(lastGood: number | null, started: number | null, now: number): BackupState {
  if (lastGood !== null) return now - lastGood <= LATE_AFTER ? "ok" : "late";
  if (started === null) return "none";
  return now - started <= FIRST_BACKUP_WITHIN ? "starting" : "late";
}

async function readTime(name: string): Promise<number | null> {
  try {
    const text = await readFile(path.join(process.env.BACKUP_STATUS_DIR || "/backup-status", name), "utf8");
    return /^\d{9,11}$/.test(text.trim()) ? Number(text.trim()) : null;
  } catch {
    return null;
  }
}

async function databaseAnswers(timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const asked = db.query("SELECT 1").then(
    () => true,
    () => false
  );
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkSite(timeoutMs = 10_000): Promise<{ ok: boolean; database: boolean; backup: BackupState }> {
  const [database, lastGood, started] = await Promise.all([
    databaseAnswers(timeoutMs),
    readTime("last-good"),
    readTime("started"),
  ]);
  return { ok: database, database, backup: backupState(lastGood, started, Date.now() / 1000) };
}
