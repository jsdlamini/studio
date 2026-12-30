// Turns a table into an Excel file with scripts/roster-export.py.
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export type SheetTable = { title?: string; headers: string[]; rows: (string | number | null)[][] };

/** pnpm starts the app in apps/studio, but the script is in the top folder. */
function script(): string {
  const places = [process.cwd(), join(process.cwd(), "..", "..")].map((top) => join(top, "scripts", "roster-export.py"));
  return places.find((p) => existsSync(p)) ?? places[0];
}

/** A download, or a plain error when the file could not be made. */
export async function xlsxResponse(table: SheetTable, filename: string): Promise<Response> {
  const dir = await mkdtemp(join(tmpdir(), "marks-export-"));
  try {
    await writeFile(join(dir, "data.json"), JSON.stringify(table), "utf8");
    await run("python3", [script(), join(dir, "data.json"), join(dir, "out.xlsx")], { maxBuffer: 16 * 1024 * 1024 });
    return new Response(new Uint8Array(await readFile(join(dir, "out.xlsx"))), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error("[marks-export] failed:", error);
    return Response.json({ error: "Could not build the spreadsheet." }, { status: 500 });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => { /* best-effort cleanup */ });
  }
}
