import { auth } from "@clerk/nextjs/server";
import { callSandbox } from "@/lib/sandbox-client";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 10);
const TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  md: "text/markdown; charset=utf-8",
};

const jsonError = (error: string, status: number) => Response.json({ error }, { status });

// Turns a LaTeX project into a Word or Markdown file. The work happens in the
// sandbox, because the paper's own commands decide which files are read.
export async function POST(request: Request) {
  const { userId } = await auth();
  const who = userId || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  if (!checkRateLimit(`export:${who}`)) return jsonError("Too many exports. Wait a minute and try again.", 429);

  const body = (await request.json().catch(() => null)) as {
    rootFile?: string;
    format?: string;
    files?: { path?: unknown; content?: unknown; encoding?: unknown }[];
  } | null;
  const format = body?.format === "docx" || body?.format === "md" ? body.format : null;
  if (!format || typeof body?.rootFile !== "string" || !Array.isArray(body.files) || body.files.length > 1000) {
    return jsonError("Provide a LaTeX file and a format.", 400);
  }

  const data = await callSandbox<{ file?: string; references?: boolean; missing?: string[] }>("/export", { rootFile: body.rootFile, format, files: body.files });
  if (!("file" in data) || !data.file) return jsonError(data.error || "Export failed.", 502);
  const notes = [
    data.references === false ? "The references were left out, because the .bib file has a mistake in it." : "",
    data.missing?.length ? `These pictures could not be included: ${data.missing.slice(0, 5).join(", ")}.` : "",
  ].filter(Boolean);
  return new Response(new Uint8Array(Buffer.from(data.file, "base64")), {
    headers: { "Content-Type": TYPES[format], "Cache-Control": "no-store", "X-Export-Notes": encodeURIComponent(notes.join(" ")) },
  });
}
