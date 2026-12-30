// Where project pictures and fonts are kept: one folder for each person and project.
import { join, normalize } from "node:path";

export const ASSETS_ROOT = process.env.PROJECT_ASSETS_DIR || "/app/data/assets";

export function sanitizeRelPath(value: string): string {
  const parts = normalize(value)
    .replace(/\\/g, "/")
    .split("/")
    .filter((p) => p && p !== "." && p !== "..");
  return parts.join("/");
}

/** Null when the id is empty, so that nobody's whole folder is ever meant by mistake. */
export function projectAssetFolder(userId: string, projectId: string): string | null {
  const [user, project] = [sanitizeRelPath(userId), sanitizeRelPath(projectId)];
  return user && project ? join(ASSETS_ROOT, user, project) : null;
}
