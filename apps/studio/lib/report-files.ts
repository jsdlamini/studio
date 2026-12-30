// Where handed-in reports are kept: beside the course's other files, so that
// deleting the course takes them too. Each version has its own name.
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, normalize } from "node:path";
import JSZip from "jszip";
import { courseFolder } from "@/lib/course-teaching";
import type { StoredResearchProject } from "@/lib/research-project-store";

export const MAX_REPORT_BYTES = 25 * 1024 * 1024;
const MAX_SOURCE_BYTES = 40 * 1024 * 1024;

const folder = (courseId: number) => join(courseFolder(courseId), "reports");
const file = (courseId: number, id: number, version: number, kind: "pdf" | "zip") => join(folder(courseId), `${id}-${version}.${kind}`);

/** The first bytes of a PDF. Some programs write a little before them. */
export const isPdf = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 1024)).includes("%PDF-");

export async function writeReport(courseId: number, id: number, version: number, pdf: Uint8Array, source: Uint8Array | null) {
  await mkdir(folder(courseId), { recursive: true });
  await writeFile(file(courseId, id, version, "pdf"), pdf);
  if (source) await writeFile(file(courseId, id, version, "zip"), source);
}

export const readReport = (courseId: number, id: number, version: number, kind: "pdf" | "zip") =>
  readFile(file(courseId, id, version, kind)).catch(() => null);

export async function removeReportFiles(courseId: number, id: number, version: number) {
  for (const kind of ["pdf", "zip"] as const) {
    await rm(file(courseId, id, version, kind), { force: true }).catch((error) => console.error("[reports] could not remove a file:", error));
  }
}

const safe = (path: string) => normalize(path).replace(/\\/g, "/").split("/").filter((p) => p && p !== "." && p !== "..").join("/");

/** The project's files as they are now, pictures included. Null when they are
 *  too large to keep, since the PDF is what is marked. */
export async function zipProject(userId: string, project: StoredResearchProject): Promise<Uint8Array | null> {
  const zip = new JSZip();
  let size = 0;
  for (const e of project.entries) {
    const path = safe(e.path);
    if (e.kind !== "file" || !path || !e.content) continue;
    size += e.content.length;
    // A picture kept inside the project is a data address.
    const picture = /^data:[^,]*;base64,/.exec(e.content);
    if (picture) zip.file(path, e.content.slice(picture[0].length), { base64: true });
    else zip.file(path, e.content);
  }
  const root = join(process.env.PROJECT_ASSETS_DIR || "/app/data/assets", userId, safe(project.id));
  const walk = async (dir: string, prefix: string): Promise<void> => {
    for (const x of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (size > MAX_SOURCE_BYTES) return;
      const path = join(dir, x.name);
      if (x.isDirectory()) await walk(path, `${prefix}${x.name}/`);
      else if (x.isFile()) {
        size += (await stat(path)).size;
        if (size <= MAX_SOURCE_BYTES) zip.file(`${prefix}${x.name}`, await readFile(path));
      }
    }
  };
  if (safe(project.id)) await walk(root, "");
  if (size > MAX_SOURCE_BYTES) return null;
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
