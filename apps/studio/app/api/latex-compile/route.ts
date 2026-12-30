import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, normalize } from "node:path";
import { auth } from "@clerk/nextjs/server";
import { latexProblems, type Problem } from "@/lib/problems";
import { texProgramFor, type TexProgram } from "@/lib/tex-engine";
import { diagnoseLatexErrors, diagnoseMissingFigures, isBinaryAssetName, looksLikeBase64, stripDataUrlPrefix, validMagicBytes } from "@/lib/latex-diagnostics";
import { callSandbox } from "@/lib/sandbox-client";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";

const ASSETS_ROOT = process.env.PROJECT_ASSETS_DIR || "/app/data/assets";
// The persistent build dir lives in /tmp (writable by the non-root app user;
// /app/data is root-owned so /app/data/build can't be created at runtime).
const BUILD_ROOT = process.env.PROJECT_BUILD_DIR || "/tmp/wiserfiles-build";
// Per-project build dirs are evicted when they exceed this (in bytes).
const BUILD_DIR_MAX_BYTES = 300 * 1024 * 1024;

function sanitizeAssetPath(value: string): string {
  const parts = normalize(value)
    .replace(/\\/g, "/")
    .split("/")
    .filter((p) => p && p !== "." && p !== "..");
  return parts.join("/");
}

// Persistent per-project build dir so latexmk can reuse .aux/.fdb_latexmk and
// skip unchanged work (fast recompiles).
function buildDirPath(userId: string, projectId: string): string {
  return join(BUILD_ROOT, userId, sanitizeAssetPath(projectId));
}

async function dirSizeRecursive(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await dirSizeRecursive(full);
    } else {
      try {
        total += (await stat(full)).size;
      } catch {
        /* ignore */
      }
    }
  }
  return total;
}

// Recursively copy a project's stored images (figures) into the compile temp
// dir so \includegraphics resolves without shipping base64 in the POST body.
// Corrupt binary files (bad magic bytes) are skipped and recorded by name so
// the user gets a clear message instead of a raw pdflatex parse failure.
async function copyAssetsRecursive(
  srcDir: string,
  destDir: string,
  corrupt: string[] = [],
  prefix = ""
): Promise<void> {
  let entries;
  try {
    entries = await readdir(srcDir, { withFileTypes: true });
  } catch {
    return; // no stored assets for this project
  }
  for (const entry of entries) {
    const src = join(srcDir, entry.name);
    const dest = join(destDir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await mkdir(dest, { recursive: true });
      await copyAssetsRecursive(src, dest, corrupt, rel);
    } else {
      if (isBinaryAssetName(rel)) {
        const bytes = await readFile(src);
        if (!validMagicBytes(rel, bytes)) {
          corrupt.push(rel);
          continue;
        }
      }
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(src, dest);
    }
  }
}

async function writeProjectFile(targetPath: string, path: string, content: string): Promise<void> {
  const isEncoded =
    isBinaryAssetName(path) || (/\.(eps|svg)$/i.test(path) && looksLikeBase64(content));
  if (isEncoded) {
    await writeFile(targetPath, Buffer.from(stripDataUrlPrefix(content), "base64"));
  } else {
    await writeFile(targetPath, content, "utf8");
  }
}

// The exact bytes writeProjectFile would produce for a path/content pair.
function projectFileBytes(path: string, content: string): Buffer {
  const isEncoded =
    isBinaryAssetName(path) || (/\.(eps|svg)$/i.test(path) && looksLikeBase64(content));
  return isEncoded
    ? Buffer.from(stripDataUrlPrefix(content), "base64")
    : Buffer.from(content, "utf8");
}

async function fileBytesEqual(targetPath: string, expected: Buffer): Promise<boolean> {
  try {
    const existing = await readFile(targetPath);
    return existing.equals(expected);
  } catch {
    return false;
  }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 15;
const GUEST_RATE_WINDOW_MS = 60 * 60 * 1000;
const GUEST_RATE_MAX_REQUESTS = 10;
// "Update as I type" sends many small, cheap builds.
const TYPING_MAX_REQUESTS = 90;
const checkTypingRateLimit = createRateLimiter(RATE_WINDOW_MS, TYPING_MAX_REQUESTS);
const checkRateLimit = createRateLimiter(RATE_WINDOW_MS, RATE_MAX_REQUESTS);
const checkGuestRateLimit = createRateLimiter(GUEST_RATE_WINDOW_MS, GUEST_RATE_MAX_REQUESTS);

type CompileInputFile = {
  path: string;
  content: string;
};

type CompileRequestPayload = {
  rootFile?: string;
  files?: CompileInputFile[];
  projectId?: string;
  clean?: boolean;
  /** One fast pass over the last build, for updates while typing. */
  quick?: boolean;
  /** Sent by the editor itself, not by a press of Compile. */
  auto?: boolean;
};

type SandboxLatexResult = {
  needsFull?: boolean;
  needsFiles?: boolean;
  settled?: boolean;
  missingEngine?: boolean;
  failed?: boolean;
  pdf?: string | null;
  log?: string | null;
  synctex?: string | null;
  stdout?: string;
  stderr?: string;
};

type LatexEngine = { name: "latexmk" | "tectonic" };

type AutoInstallResult =
  | {
      ok: true;
      packageName: string;
    }
  | {
      ok: false;
      detail: string;
    };

const STY_TO_APT_HINTS: Record<string, string[]> = {
  siunitx: ["texlive-science"],
  ieeetran: ["texlive-publishers"],
  xstring: ["texlive-latex-extra"],
  pgfplots: ["texlive-pictures"],
  tikz: ["texlive-pictures"],
  algorithm2e: ["texlive-science"],
  minted: ["texlive-latex-extra", "python3-pygments"],
  biblatex: ["texlive-bibtex-extra", "biber"],
  csquotes: ["texlive-latex-extra"],
  xcolor: ["texlive-latex-recommended"],
  fontawesome5: ["texlive-fonts-extra"],
};

const STY_TO_TLMGR_HINTS: Record<string, string[]> = {
  siunitx: ["siunitx"],
  pgfplots: ["pgfplots"],
  tikz: ["pgf"],
  algorithm2e: ["algorithm2e"],
  minted: ["minted"],
  biblatex: ["biblatex"],
  csquotes: ["csquotes"],
  xcolor: ["xcolor"],
  fontawesome5: ["fontawesome5"],
};

const engineLabel = (engine: LatexEngine, program: TexProgram) =>
  engine.name === "latexmk" && program !== "pdflatex" ? (program === "xelatex" ? "XeLaTeX" : "LuaLaTeX") : engine.name;

const ENGINES: LatexEngine[] = [{ name: "latexmk" }, { name: "tectonic" }];

function jsonError(message: string, status: number, mainLog?: string, mainLogFileName?: string) {
  return Response.json(
    {
      error: message,
      mainLog,
      mainLogFileName,
    },
    { status }
  );
}

function isSafeProjectPath(filePath: string) {
  if (!filePath || filePath.endsWith("/")) return false;
  if (filePath.includes("\0")) return false;
  if (filePath.startsWith("/") || filePath.startsWith("\\")) return false;

  const normalized = normalize(filePath).replaceAll("\\", "/");
  if (normalized.startsWith("../") || normalized.includes("/../") || normalized === "..") return false;

  return true;
}

function sanitizeFileName(fileName: string) {
  const base = fileName.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return base || "compiled.pdf";
}

function buildPdfOutputPath(rootFile: string) {
  // latexmk/pdflatex write the output to the current working directory using
  // the file's basename, NOT next to the input. A root like tests/paper.tex
  // therefore produces ./paper.pdf, not ./tests/paper.pdf.
  const base = basename(normalize(rootFile));
  const extensionIndex = base.lastIndexOf(".");
  if (extensionIndex === -1) return `${base}.pdf`;
  return `${base.slice(0, extensionIndex)}.pdf`;
}

function buildLogOutputPath(rootFile: string) {
  const base = basename(normalize(rootFile));
  const extensionIndex = base.lastIndexOf(".");
  if (extensionIndex === -1) return `${base}.log`;
  return `${base.slice(0, extensionIndex)}.log`;
}

function buildSynctexPath(rootFile: string) {
  const base = basename(normalize(rootFile));
  const extensionIndex = base.lastIndexOf(".");
  if (extensionIndex === -1) return `${base}.synctex.gz`;
  return `${base.slice(0, extensionIndex)}.synctex.gz`;
}

async function readMainLogIfAvailable(tempDir: string, rootFile: string) {
  const logFileName = buildLogOutputPath(rootFile);
  const logPath = join(tempDir, logFileName);

  try {
    const raw = await readFile(logPath, "utf8");
    const maxChars = 200_000;
    return {
      text: raw.length > maxChars ? raw.slice(raw.length - maxChars) : raw,
      fileName: sanitizeFileName(logFileName),
    };
  } catch {
    return null;
  }
}

function extractErrorDetail(error: unknown) {
  if (typeof error === "object" && error !== null) {
    const withDetails = error as { stderr?: string; stdout?: string; message?: string };
    const combined = [withDetails.stderr, withDetails.stdout, withDetails.message]
      .filter((value): value is string => Boolean(value && value.trim()))
      .join("\n")
      .trim();

    if (combined) {
      return combined.split("\n").slice(-10).join("\n");
    }
  }

  if (error instanceof Error) return error.message;
  return "unknown compile error";
}

function extractMissingStyName(detail: string) {
  const styMatch = detail.match(/File [`']([^`']+)\.sty['`] not found/i);
  if (styMatch?.[1]) return styMatch[1].toLowerCase();
  const clsMatch = detail.match(/File [`']([^`']+)\.cls['`] not found/i);
  return clsMatch?.[1]?.toLowerCase() || "";
}

function getMissingStyPackageHint(detail: string) {
  const sty = extractMissingStyName(detail);
  if (!sty) return "";
  const hints = STY_TO_APT_HINTS[sty];
  if (!hints?.length) {
    return `Missing package '${sty}.sty'. Install the TeX package that provides it, then re-run compile.`;
  }

  const installCmd = `sudo apt-get install -y ${hints.join(" ")}`;
  return `Missing package '${sty}.sty'. Install with: ${installCmd} and re-run compile.`;
}

function getTlmgrPackageCandidates(sty: string) {
  const normalized = sty.toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const mapped = STY_TO_TLMGR_HINTS[normalized] ?? [];
  return Array.from(new Set([normalized, ...mapped])).filter(Boolean);
}

// Missing packages are installed inside the sandbox, never in this container.
async function tryAutoInstallMissingSty(sty: string): Promise<AutoInstallResult> {
  const failures: string[] = [];
  for (const pkg of getTlmgrPackageCandidates(sty)) {
    const result = await callSandbox<{ ok?: boolean; detail?: string }>("/latex-install", { pkg });
    if ("ok" in result && result.ok) return { ok: true, packageName: pkg };
    failures.push(("detail" in result && result.detail) || result.error || `Could not install ${pkg}.`);
  }
  return { ok: false, detail: failures.join("\n") || `Could not install '${sty}'.` };
}

const GENERATED_EXT = /\.(pdf|log|synctex\.gz|aux|fdb_latexmk|fls)$/i;

// Pictures rarely change between builds, so a large file is first sent as a
// checksum. The sandbox asks for the bytes when it does not have them.
const CHECKSUM_MIN_BYTES = 64 * 1024;
type SandboxFile = { path: string; b64?: string; sha256?: string };

async function collectFiles(dir: string, rootFile: string, checksums: boolean, prefix = ""): Promise<SandboxFile[]> {
  const out: SandboxFile[] = [];
  const rootBase = basename(rootFile).replace(/\.tex$/i, "");
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...(await collectFiles(join(dir, entry.name), rootFile, checksums, rel)));
    } else if (entry.isFile()) {
      // Our own copies of the last build's output are not project inputs.
      if (!prefix && entry.name.startsWith(`${rootBase}.`) && GENERATED_EXT.test(entry.name)) continue;
      const bytes = await readFile(join(dir, entry.name));
      out.push(
        checksums && bytes.length >= CHECKSUM_MIN_BYTES
          ? { path: rel, sha256: createHash("sha256").update(bytes).digest("hex") }
          : { path: rel, b64: bytes.toString("base64") }
      );
    }
  }
  return out;
}

// Compile in the sandbox container. LaTeX can read files and run programs, so
// it must not run next to the app's secrets. The outputs are copied back into
// tempDir for the log, SyncTeX and PDF readers below.
async function compileWithEngine(
  tempDir: string,
  rootFile: string,
  engine: LatexEngine,
  program: TexProgram,
  { persistent = false, quick = false, signal }: { persistent?: boolean; quick?: boolean; signal?: AbortSignal } = {}
): Promise<{ pdfBytes: Buffer; warnings: string[]; problems: Problem[]; quick: boolean; settled: boolean; failed: boolean }> {
  const pdfPath = join(tempDir, buildPdfOutputPath(rootFile));
  const marker = join(tempDir, ".sandbox-build");
  // Start again when the program changes: their helper files do not mix.
  const fresh = (await readFile(marker, "utf8").catch(() => null)) !== program;
  const send = async (asQuick: boolean, checksums: boolean) =>
    callSandbox<SandboxLatexResult>("/latex", {
      engine: engine.name,
      program,
      rootFile,
      files: (await collectFiles(tempDir, rootFile, checksums)).filter((f) => f.path !== ".sandbox-build"),
      fresh,
      quick: asQuick,
      buildKey: persistent ? createHash("sha256").update(tempDir).digest("hex") : undefined,
    }, signal);
  const checksums = persistent && !fresh;
  let result = await send(quick, checksums);
  if ("needsFiles" in result && result.needsFiles) result = await send(quick, false);
  // Nothing to build on yet: make the first full build.
  if ("needsFull" in result && result.needsFull) {
    quick = false;
    result = await send(false, false);
  }
  if ("missingEngine" in result && result.missingEngine) {
    throw Object.assign(new Error(`${engine.name} is not installed in the sandbox.`), { code: "ENOENT", syscall: "spawn" });
  }
  if (!("failed" in result)) throw new Error(result.error || "The compiler is unavailable right now.");

  const outputs: Array<[string, string | null | undefined]> = [
    [pdfPath, result.pdf],
    [join(tempDir, buildLogOutputPath(rootFile)), result.log],
    [join(tempDir, buildSynctexPath(rootFile)), result.synctex],
  ];
  for (const [path, b64] of outputs) {
    if (b64) await writeFile(path, Buffer.from(b64, "base64"));
    else await rm(path, { force: true });
  }
  if (persistent) await writeFile(marker, program);

  // -interaction=nonstopmode continues past document errors and still writes a
  // PDF. If one was produced, return it with the errors surfaced as warnings.
  const engineError: unknown = result.failed
    ? Object.assign(new Error("The LaTeX compiler reported errors."), { stdout: result.stdout, stderr: result.stderr })
    : null;

  try {
    const pdfBytes = await readFile(pdfPath);
    const logData = await readMainLogIfAvailable(tempDir, rootFile);
    const warnings = engineError && logData ? diagnoseLatexErrors(logData.text) : [];
    return { pdfBytes, warnings, problems: logData ? latexProblems(logData.text, rootFile) : [], quick, settled: !quick || result.settled === true, failed: Boolean(result.failed) };
  } catch (error) {
    throw engineError ?? error;
  }
}

// Writes the project into a fresh temp dir (text files, inline images, .bib
// stubs, and stored figures). Each engine gets its own fresh dir so a previous
// engine's generated files (.fdb_latexmk, .aux, .nav) can't make the next one
// a no-op.
async function prepareCompileDir(
  files: CompileInputFile[],
  rootFile: string,
  userId: string | null,
  projectId: string | undefined,
  corruptFigures: string[] = [],
  persistent = false
): Promise<string> {
  let tempDir: string;
  if (persistent && userId && projectId) {
    tempDir = buildDirPath(userId, projectId);
    await mkdir(tempDir, { recursive: true });
  } else {
    tempDir = await mkdtemp(join(tmpdir(), "wiserfiles-latex-"));
  }

  const fileMap = new Map<string, string>();
  for (const file of files) {
    if (!file || typeof file.path !== "string" || typeof file.content !== "string") {
      throw new Error("Each file must include string path and content.");
    }
    const path = file.path.trim();
    if (!isSafeProjectPath(path)) {
      throw new Error(`Unsafe file path: ${path}`);
    }
    fileMap.set(path, file.content);
  }

  if (!fileMap.has(rootFile)) {
    throw new Error(`Root file not found in project: ${rootFile}`);
  }

  for (const [path, content] of fileMap.entries()) {
    const targetPath = join(tempDir, path);
    await mkdir(dirname(targetPath), { recursive: true });
    // When reusing a persistent build dir, only rewrite files whose bytes
    // actually changed so latexmk's .fdb_latexmk keeps them as up-to-date and
    // skips the work (fast recompiles).
    if (persistent && userId && projectId) {
      const unchanged = await fileBytesEqual(targetPath, projectFileBytes(path, content));
      if (unchanged) continue;
    }
    await writeProjectFile(targetPath, path, content);
  }

  // Create empty .bib files for any \bibliography{} references that have no
  // matching file, so bibtex/biber doesn't fail.
  for (const [path, content] of fileMap.entries()) {
    if (!path.endsWith(".tex")) continue;
    const bibMatches = content.matchAll(/\\bibliography\{([^}]+)\}/g);
    for (const match of bibMatches) {
      const bibFiles = match[1].split(",").map((s) => s.trim());
      for (const bibFile of bibFiles) {
        const bibPath = bibFile.endsWith(".bib") ? bibFile : `${bibFile}.bib`;
        const relPath = bibPath.startsWith("/") ? bibPath.slice(1) : bibPath;
        const targetPath = join(tempDir, relPath);
        if (!fileMap.has(relPath)) {
          await mkdir(dirname(targetPath), { recursive: true });
          await writeFile(targetPath, "% Auto-generated empty bibliography\n", "utf8");
        } else if (!content || !content.trim()) {
          await mkdir(dirname(targetPath), { recursive: true });
          await writeFile(targetPath, "% Auto-generated empty bibliography\n", "utf8");
        }
      }
    }
  }

  // Beamer writes .nav/.toc/.snm/.out/.vrb at \end{document} and reads them on
  // the next pass. Pre-create empty stubs so latexmk's first pass never sees
  // "No file X.nav." and reports a misleading "Missing input file" when the
  // document also has an unrelated error (e.g. an undefined environment).
  const usesBeamer = [...fileMap.values()].some((c) =>
    /\\documentclass(?:\[[^\]]*\])?\{beamer\}/.test(c)
  );
  if (usesBeamer) {
    const rootBase = rootFile.replace(/\.tex$/i, "");
    for (const ext of ["nav", "toc", "snm", "out", "vrb"]) {
      const stubPath = `${rootBase}.${ext}`;
      if (!fileMap.has(stubPath)) {
        const targetPath = join(tempDir, stubPath);
        // Only create an empty stub when the file doesn't already exist. Never
        // clobber a .toc/.nav that latexmk generated on a previous pass — that
        // would empty the table of contents and section navigation.
        const exists = await stat(targetPath).then(() => true).catch(() => false);
        if (!exists) {
          await mkdir(dirname(targetPath), { recursive: true });
          await writeFile(targetPath, "", "utf8");
        }
      }
    }
  }

  // Copy stored project figures into the compile dir.
  if (projectId && userId) {
    await copyAssetsRecursive(
      join(ASSETS_ROOT, userId, sanitizeAssetPath(projectId)),
      tempDir,
      corruptFigures
    );
  }

  return tempDir;
}

// Serve the compiled project's SyncTeX data (main.synctex.gz) so the client can
// map PDF text <-> source lines. Reads from the persistent per-project build
// dir used by the latexmk engine.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  const url = new URL(request.url);
  if (url.searchParams.get("synctex") !== "1") return jsonError("Missing synctex parameter.", 400);
  const rootFile = (url.searchParams.get("root") || "main.tex").trim();
  const projectId = url.searchParams.get("projectId");
  if (!projectId) return jsonError("projectId is required.", 400);
  if (!isSafeProjectPath(rootFile) || !rootFile.toLowerCase().endsWith(".tex")) {
    return jsonError("Invalid root LaTeX file path.", 400);
  }

  const synctexFileName = buildSynctexPath(rootFile);
  const synctexPath = join(buildDirPath(userId, projectId), synctexFileName);
  try {
    const bytes = await readFile(synctexPath);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${synctexFileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return jsonError("SyncTeX data not found. Recompile the project.", 404);
  }
}

// Headers only carry plain ASCII. One accented letter or curly quote in the
// log used to make the whole compile fail.
const headerSafe = (text: string) => text.replace(/[^\x20-\x7e]+/g, "?").slice(0, 2000);

/** As many problems as fit in a header that every proxy accepts. */
function problemsHeader(problems: Problem[]): string {
  const list = problems.map((p) => ({ ...p, message: p.message.slice(0, 200) }));
  let encoded = encodeURIComponent(JSON.stringify(list));
  while (encoded.length > 3500 && list.length > 1) {
    list.pop();
    encoded = encodeURIComponent(JSON.stringify(list));
  }
  return encoded;
}

export async function POST(request: Request) {
  const { userId } = await auth();
  // Guests may compile a limited number of times (gated client-side too);
  // rate-limit by user when signed in, otherwise by IP.
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || "anonymous";
  const rateKey = userId ? `latex-compile:${userId}` : `latex-compile:guest:${ip}`;
  // Guests are counted before the body is read; signed-in people after it, since
  // updates while typing have their own, larger allowance.
  const tooMany = () => jsonError("Compile limit reached. Sign in for unlimited compiling.", 429);
  if (!userId && !checkGuestRateLimit(rateKey)) return tooMany();

  try {
    let payload: CompileRequestPayload;

    try {
      const raw = await request.text();
      if (!raw.trim()) {
        return jsonError("Empty compile payload.", 400);
      }
      try {
        payload = JSON.parse(raw) as CompileRequestPayload;
      } catch (parseError) {
        console.error(
          "[latex-compile] invalid JSON body:",
          JSON.stringify({
            bytes: raw.length,
            head: raw.slice(0, 200),
            error: parseError instanceof Error ? parseError.message : String(parseError),
          })
        );
        return jsonError(
          "Compile payload could not be read. If the project has many large figures, try re-importing the project.",
          400
        );
      }
    } catch (readError) {
      console.error(
        "[latex-compile] failed to read request body:",
        readError instanceof Error ? readError.message : String(readError)
      );
      return jsonError("Compile payload could not be read.", 400);
    }

  if (userId && !(payload.auto === true ? checkTypingRateLimit(rateKey) : checkRateLimit(rateKey))) {
    return payload.auto === true ? jsonError("Updating again in a moment.", 429) : tooMany();
  }

  const files = payload.files ?? [];
  if (!Array.isArray(files) || !files.length) {
    return jsonError("Provide at least one project file to compile.", 400);
  }

  const rootFile = (payload.rootFile || "main.tex").trim();
  if (!isSafeProjectPath(rootFile) || !rootFile.toLowerCase().endsWith(".tex")) {
    return jsonError("Invalid root LaTeX file path.", 400);
  }

  const program = texProgramFor(files.filter((f) => typeof f?.path === "string" && typeof f.content === "string"), rootFile);
  let hasMissingEngine = false;
  const engineErrors: string[] = [];
  const missingEngineDetails: string[] = [];
  const autoInstallAttempts = new Set<string>();
  const corruptFigures: string[] = [];
  let lastLogData: { text?: string; fileName?: string } | null = null;

  // Incremental builds: reuse a per-project build dir so latexmk can skip
  // unchanged work via its .fdb_latexmk dependency tracking. A "clean" request
  // (or an oversized dir) resets it.
  const usePersistentBuild = Boolean(userId && payload.projectId);
  if (usePersistentBuild) {
    const buildDir = buildDirPath(userId!, payload.projectId!);
    if (payload.clean) {
      await rm(buildDir, { recursive: true, force: true });
    } else {
      const size = await dirSizeRecursive(buildDir);
      if (size > BUILD_DIR_MAX_BYTES) {
        await rm(buildDir, { recursive: true, force: true });
      }
    }
  }

  // Half-typed commands must not send Studio looking for packages to install.
  const auto = payload.auto === true;
  for (const engine of auto ? ENGINES.slice(0, 1) : ENGINES) {
    let tempDir: string | null = null;
    let tempDirPersistent = false;
    try {
      const persistent = engine.name === "latexmk" && usePersistentBuild;
      tempDir = await prepareCompileDir(files, rootFile, userId, payload.projectId, corruptFigures, persistent);
      tempDirPersistent = persistent;
      const { pdfBytes, warnings, problems, quick, settled, failed } = await compileWithEngine(tempDir, rootFile, engine, program, {
        persistent,
        quick: persistent && payload.quick === true && !payload.clean,
        signal: request.signal,
      });
      const outputName = sanitizeFileName(buildPdfOutputPath(rootFile));

      const headers: Record<string, string> = {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${outputName}"`,
        "Cache-Control": "no-store",
        "X-Latex-Engine": engineLabel(engine, program),
      };
      if (failed) headers["X-Latex-Failed"] = "1";
      if (quick) headers["X-Latex-Quick"] = settled ? "settled" : "unsettled";
      if (warnings.length) {
        headers["X-Latex-Warnings"] = headerSafe(warnings.join(" | "));
      }
      if (problems.length) headers["X-Latex-Problems"] = problemsHeader(problems);

      return new Response(new Uint8Array(pdfBytes), { status: 200, headers });
    } catch (error) {
      if (request.signal.aborted) return jsonError("Compile stopped.", 499);
      if (tempDir && !lastLogData) {
        lastLogData = await readMainLogIfAvailable(tempDir, rootFile);
      }
      const maybeCode = error as { code?: string };
      // Only a genuine spawn failure means the binary itself is absent. An
      // ENOENT with syscall "open" is the *output* PDF being missing (the
      // engine ran but produced no PDF), not a missing engine.
      const missingBinary =
        maybeCode.code === "ENOENT" && (error as { syscall?: string }).syscall === "spawn";
      let detail = extractErrorDetail(error);
      // When the compiler ran but wrote no PDF, surface the real LaTeX errors
      // from the log instead of the unhelpful "ENOENT open ...pdf".
      if (/ENOENT.*\.pdf/i.test(detail) && lastLogData?.text) {
        const logErrors = diagnoseLatexErrors(lastLogData.text);
        detail = logErrors.length
          ? `LaTeX produced no PDF. ${logErrors.join(" ")}`
          : "LaTeX produced no PDF — the compiler ran but wrote no output. Check the log for details.";
      }

      if (missingBinary) {
        hasMissingEngine = true;
        missingEngineDetails.push(`${engine.name}: ${detail || "spawn failed"}`);
        console.error(
          "[latex-compile] spawn ENOENT",
          engine.name,
          JSON.stringify({ code: maybeCode.code, message: error instanceof Error ? error.message : String(error) })
        );
        continue;
      }

      const missingSty = extractMissingStyName(detail);
      if (missingSty && !auto && !autoInstallAttempts.has(missingSty)) {
        autoInstallAttempts.add(missingSty);
        const installResult = await tryAutoInstallMissingSty(missingSty);

        if (installResult.ok) {
          let retryDir: string | null = null;
          try {
            retryDir = await prepareCompileDir(files, rootFile, userId, payload.projectId, corruptFigures);
            const { pdfBytes, warnings, problems } = await compileWithEngine(retryDir, rootFile, engine, program);
            const outputName = sanitizeFileName(buildPdfOutputPath(rootFile));

            const retryHeaders: Record<string, string> = {
              "Content-Type": "application/pdf",
              "Content-Disposition": `attachment; filename="${outputName}"`,
              "Cache-Control": "no-store",
              "X-Latex-Engine": engineLabel(engine, program),
              "X-Latex-Autoinstall": `tlmgr:${installResult.packageName}`,
            };
            if (warnings.length) {
              retryHeaders["X-Latex-Warnings"] = headerSafe(warnings.join(" | "));
            }
            if (problems.length) retryHeaders["X-Latex-Problems"] = problemsHeader(problems);

            return new Response(new Uint8Array(pdfBytes), { status: 200, headers: retryHeaders });
          } catch (retryError) {
            const retryDetail = extractErrorDetail(retryError);
            const retryHint = getMissingStyPackageHint(retryDetail);
            engineErrors.push(
              `${engine.name} (after auto-install): ${retryDetail}${retryHint ? `\nHint: ${retryHint}` : ""}`
            );
            continue;
          } finally {
            if (retryDir) await rm(retryDir, { recursive: true, force: true });
          }
        }

        engineErrors.push(
          `${engine.name} (auto-install failed for ${missingSty}.sty): ${installResult.detail}`
        );
      }

      const hint = getMissingStyPackageHint(detail);
      const nonAsciiHint = /ByteString|greater than 255/.test(detail)
        ? "Your document contains a non-ASCII character (e.g. ≠, ≤, ≥, −). Replace it with the LaTeX command (e.g. \\neq, \\leq, \\geq) or compile with XeLaTeX."
        : "";
      engineErrors.push(
        `${engine.name}: ${detail}${hint ? `\nHint: ${hint}` : ""}${nonAsciiHint ? `\nHint: ${nonAsciiHint}` : ""}`
      );
    } finally {
      if (tempDir && !tempDirPersistent) {
        await rm(tempDir, { recursive: true, force: true });
      }
    }
  }

  if (hasMissingEngine && !engineErrors.length) {
    const engineDetail = missingEngineDetails.length
      ? `\n\nEngine diagnostics:\n${missingEngineDetails.join("\n")}`
      : "";
    return jsonError(
      `No LaTeX engine is available in the sandbox. Install latexmk or tectonic in its image.${engineDetail}`,
      503,
      lastLogData?.text,
      lastLogData?.fileName
    );
  }

  if (engineErrors.length) {
    const missing = diagnoseMissingFigures(engineErrors);
    const corrupt = [...new Set(corruptFigures)];
    let message = `LaTeX compile failed.\n${engineErrors.join("\n\n")}`;
    if (corrupt.length) {
      message +=
        `\n\nCorrupt figures: ${corrupt.join(", ")}. ` +
        "These files failed image validation on the server and were not compiled — re-import the project to repair them.";
    }
    if (missing.length) {
      message += `\n\nMissing figures: ${missing.join(", ")}.`;
      message +=
        " These are usually image files that did not reach the compiler — " +
        "re-compile to re-upload them, or re-import the project.";
    }
    return jsonError(message, 500, lastLogData?.text, lastLogData?.fileName);
  }

  return jsonError(
    "Unable to compile LaTeX project.",
    500,
    lastLogData?.text,
    lastLogData?.fileName
  );
  } catch (unhandled) {
    console.error(
      "[latex-compile] unhandled error:",
      unhandled instanceof Error ? unhandled.stack || unhandled.message : String(unhandled)
    );
    return jsonError(
      `Compile failed unexpectedly: ${unhandled instanceof Error ? unhandled.message : String(unhandled)}`,
      500
    );
  }
}
