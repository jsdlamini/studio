// Standalone sandbox runner: the only place user-submitted code executes.
//
// Runs in its own container with no app secrets and no route to the database.
// The web app reaches it over a private network:
//   POST /run     { command, files }              one allowlisted command
//   POST /code    { language, files, mainPath }   run a program
//   POST /test    { mode, files, testFile... }    unit-test grading
//   POST /figure  { code, files, mainPath }       matplotlib -> PNG (base64)
//   POST /export  { files, rootFile, format }     LaTeX -> Word or Markdown (base64)
//   POST /latex   { files, engine, rootFile }     LaTeX -> PDF (base64)
//                 { quick: true }                 one fast pass over an earlier build
//   POST /latex-install { pkg }                   add a TeX package
//   POST /term... interactive terminal sessions
//
// Isolation: when the runner starts as root (see docker-compose.yml) every job
// gets its own unprivileged uid and a 0700 working directory, so one student's
// program cannot read another's files, signal its processes, or read the
// runner's memory. Started without root it still works, but jobs share a user;
// it logs a warning because that is only suitable for local development.

import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { chmod, chown, lchown, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// ── Per-job isolation ────────────────────────────────────────────────────
const IS_ROOT = typeof process.getuid === "function" && process.getuid() === 0;
const UID_BASE = 20_000;
const UID_COUNT = 2_000;
// Persistent LaTeX build dirs use a separate, stable uid range.
const BUILD_UID_BASE = 40_000;
const BUILD_UID_COUNT = 20_000;
const INSTALL_UID = 19_999;
const usedUids = new Set();

if (!IS_ROOT) {
  console.warn("[sandbox] not running as root: jobs share one user. Use this for local development only.");
}

function acquireUid() {
  if (!IS_ROOT) return null;
  for (let i = 0; i < UID_COUNT; i++) {
    const uid = UID_BASE + ((acquireUid.next = ((acquireUid.next ?? -1) + 1) % UID_COUNT));
    if (!usedUids.has(uid)) {
      usedUids.add(uid);
      return uid;
    }
  }
  throw new Error("The sandbox is full. Try again shortly.");
}

// Kill everything still running as a job's uid (background processes, forks).
function killUid(uid) {
  if (uid == null) return;
  for (let pass = 0; pass < 3; pass++) {
    let found = false;
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const m = /^Uid:\s+(\d+)/m.exec(readFileSync(`/proc/${name}/status`, "utf8"));
        const state = /^State:\s+(\w)/m.exec(readFileSync(`/proc/${name}/status`, "utf8"));
        if (m && Number(m[1]) === uid && state?.[1] !== "Z") {
          found = true;
          process.kill(Number(name), "SIGKILL");
        }
      } catch { /* process already gone */ }
    }
    if (!found) return;
  }
}

async function chownTree(dir, uid) {
  if (uid == null) return;
  await chown(dir, uid, uid);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await chownTree(full, uid);
    // lchown: never follow a link a job may have planted.
    else await lchown(full, uid, uid);
  }
}

async function createJob(prefix) {
  const uid = acquireUid();
  const dir = await mkdtemp(join(tmpdir(), prefix));
  await chmod(dir, 0o700);
  if (uid != null) await chown(dir, uid, uid);
  return { uid, dir };
}

async function destroyJob(job) {
  killUid(job.uid);
  await rm(job.dir, { recursive: true, force: true }).catch(() => {});
  if (job.uid != null) usedUids.delete(job.uid);
}

// Resource limits per job: processes, open files, single-file size, CPU time.
// (No address-space limit: it breaks numpy and matplotlib; the container's
// memory limit covers that.)
let hasPrlimit = true;
try { execFileSync("prlimit", ["--version"], { stdio: "ignore" }); } catch { hasPrlimit = false; }

function limited(uid, command, args, { cpu = 60, nproc = 64 } = {}) {
  if (!hasPrlimit || uid == null) return [command, args];
  return ["prlimit", [`--nproc=${nproc}`, "--nofile=512", "--fsize=104857600", `--cpu=${cpu}`, "--core=0", "--", command, ...args]];
}

function identity(uid) {
  return uid == null ? {} : { uid, gid: uid };
}

// ── Fair queue ───────────────────────────────────────────────────────────
// A whole class pressing Run at once must wait in line, not exhaust memory.
function createQueue(limit, maxWaiting) {
  let active = 0;
  const waiting = [];
  return async function run(fn) {
    if (active >= limit) {
      if (waiting.length >= maxWaiting) {
        throw Object.assign(new Error("The code runner is busy. Try again in a few seconds."), { status: 503 });
      }
      await new Promise((resolve) => waiting.push(resolve));
    } else {
      active += 1;
    }
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}
const codeQueue = createQueue(Number(process.env.SANDBOX_CODE_CONCURRENCY || 4), 200);
const latexQueue = createQueue(Number(process.env.SANDBOX_LATEX_CONCURRENCY || 2), 40);

// Optional shared secret so code running in the sandbox cannot call the runner.
const TOKEN = process.env.SANDBOX_TOKEN || "";
if (!TOKEN) console.warn("[sandbox] SANDBOX_TOKEN is not set: programs in the sandbox can call this service.");
function authorized(req) {
  if (!TOKEN) return true;
  const given = Buffer.from(String(req.headers["x-sandbox-token"] || ""));
  const want = Buffer.from(TOKEN);
  return given.length === want.length && timingSafeEqual(given, want);
}

// Run one process as the job's user, feeding stdin and capping output.
function execWithStdin(command, args, { stdin = "", timeout = CODE_TIMEOUT_MS, maxBuffer = MAX_OUTPUT, env, cwd, uid = null, cpu, nproc, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Stopped"));
    const [bin, argv] = limited(uid, command, args, { cpu, nproc });
    const child = spawn(bin, argv, { env, cwd, stdio: ["pipe", "pipe", "pipe"], ...identity(uid) });
    const stop = () => { killUid(uid); child.kill("SIGKILL"); };
    signal?.addEventListener("abort", stop, { once: true });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const cap = () => {
      if (stdout.length > maxBuffer) stdout = stdout.slice(0, maxBuffer);
      if (stderr.length > maxBuffer) stderr = stderr.slice(0, maxBuffer);
    };
    child.stdout.on("data", (d) => { stdout += d; cap(); });
    child.stderr.on("data", (d) => { stderr += d; cap(); });
    const timer = setTimeout(() => { timedOut = true; killUid(uid); child.kill("SIGKILL"); }, timeout);
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      const info = { stdout, stderr, code: code ?? 1, killed: timedOut };
      if (timedOut) reject(Object.assign(new Error("Execution timed out"), info));
      else if (code !== 0) reject(Object.assign(new Error(`exit ${code}`), info));
      else resolve({ stdout, stderr, code: 0 });
    });
    child.stdin.on("error", () => {});
    child.stdin.write(stdin);
    child.stdin.end();
  });
}

const PORT = Number(process.env.SANDBOX_PORT || 3100);
const TIMEOUT_MS = 30_000;
const CODE_TIMEOUT_MS = 15_000;
const TERM_IDLE_TIMEOUT_MS = 30 * 60_000;
const MAX_OUTPUT = 64 * 1024;
// A terminal keeps its newest output; one poll returns at most this much.
const TERM_BUFFER = 256 * 1024;
const TERM_MAX_READ = 64 * 1024;

// Interactive terminal sessions: a live process with an open stdin, polled for
// output and fed input over /term/stdin. Stored in-memory (single sandbox
// replica) and cleaned up on exit or timeout.
const termSessions = new Map();

function cleanupTermSession(id) {
  const s = termSessions.get(id);
  if (!s) return;
  if (s.idleTimer) clearTimeout(s.idleTimer);
  if (s.cleanupTimer) clearTimeout(s.cleanupTimer);
  termSessions.delete(id);
  if (s.job) destroyJob(s.job).catch(() => {});
}

function appendTermOutput(session, text) {
  session.output += text;
  const extra = session.output.length - TERM_BUFFER;
  if (extra > 0) {
    session.output = session.output.slice(extra);
    session.dropped += extra;
  }
}

// Output after position `since`. A program that prints faster than the browser
// reads loses its oldest lines, never its newest, so the prompt always shows.
function readTermOutput(session, since) {
  const total = session.dropped + session.output.length;
  const from = Number.isInteger(since) && since >= 0 && since <= total ? since : 0;
  const start = Math.max(from, session.dropped, total - TERM_MAX_READ);
  return { output: session.output.slice(start - session.dropped), next: total, skipped: start - from };
}

// (Re)arm the idle watchdog. Every real activity (stdin, file sync) resets it;
// if nothing arrives for TERM_IDLE_TIMEOUT_MS the session and its whole
// descendant tree are killed. Polling does NOT reset it — the client polls
// continuously even while the user is away.
function armTermIdle(id) {
  const s = termSessions.get(id);
  if (!s || !s.running) return;
  if (s.idleTimer) clearTimeout(s.idleTimer);
  s.idleTimer = setTimeout(() => {
    if (s.running) {
      appendTermOutput(s, "\r\n[Terminal closed after 30 minutes of inactivity]\r\n");
      killTree(s.child.pid);
    }
  }, TERM_IDLE_TIMEOUT_MS);
}

// Kill a process and its whole descendant tree. `script` puts its shell child
// in a new session (setsid), so killing only script's process group leaks the
// `sh`/`bash` children and eventually exhausts the container's process slots
// ("Cannot fork"). Walk /proc/<pid>/task/<pid>/children and kill each subtree
// bottom-up, then the group and the process itself.
function killTree(pid) {
  try {
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    for (const childPid of children) killTree(parseInt(childPid, 10));
  } catch {
    // /proc may not expose children for exited processes; ignore.
  }
  try { process.kill(-pid, "SIGKILL"); } catch { /* not a group leader */ }
  try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
}

const ALLOWED = new Set([
  "pdflatex", "latexmk", "lualatex", "xelatex", "bibtex", "biber",
  "python3", "python", "g++", "gcc", "clang++", "clang", "make", "cmake",
  "git", "ls", "cat", "pwd", "echo", "mkdir", "rm", "cp", "mv",
  "find", "grep", "head", "tail", "wc", "touch", "chmod", "du", "df",
]);

function splitCommand(input) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(input)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3]);
  }
  return tokens;
}

function sanitizePath(path) {
  const safe = String(path).replace(/^\/+/, "").replace(/\\/g, "/");
  if (!safe || safe.includes("..") || safe.includes(":")) return null;
  const parts = safe.split("/").filter((p) => p && p !== "." && p !== "..");
  return parts.length ? parts.join("/") : null;
}

function sanitizeRelPath(path) {
  const normalized = String(path).replace(/\\/g, "/").replace(/^\.\/+/, "");
  const parts = normalized.split("/").filter((p) => p && p !== "." && p !== "..");
  return parts.length ? parts.join("/") : "main";
}

// Pictures and PDFs travel as base64 (encoding: "base64"), the rest as text.
const fileBytes = (file) => Buffer.from(file.content, file.encoding === "base64" ? "base64" : "utf8");

async function writeProjectFiles(files, tempDir, uid = null) {
  for (const file of files) {
    if (!file || typeof file.path !== "string" || typeof file.content !== "string") continue;
    const safe = sanitizeRelPath(file.path);
    const full = join(tempDir, safe);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, fileBytes(file));
  }
  await chownTree(tempDir, uid);
}

// Re-sync files into a live terminal. The session is still running and could
// swap in symlinks, so the write happens in a helper process with the
// session's own identity, never as the runner.
const SYNC_HELPER = `
const fs = require("fs"), path = require("path");
const { files, folders } = JSON.parse(fs.readFileSync(0, "utf8"));
for (const f of folders) try { fs.mkdirSync(f, { recursive: true }); } catch {}
for (const f of files) try {
  fs.mkdirSync(path.dirname(f.path), { recursive: true });
  fs.writeFileSync(f.path, Buffer.from(f.content, f.encoding));
} catch {}
`;

async function syncIntoLiveJob(files, folders, job) {
  const payload = {
    folders: folders.filter((f) => typeof f === "string").map(sanitizePath).filter(Boolean),
    files: files
      .filter((f) => f && typeof f.path === "string" && typeof f.content === "string")
      .map((f) => ({ path: sanitizeRelPath(f.path), content: f.content, encoding: f.encoding === "base64" ? "base64" : "utf8" })),
  };
  await execWithStdin(process.execPath, ["-e", SYNC_HELPER], {
    stdin: JSON.stringify(payload),
    uid: job.uid,
    cwd: job.dir,
    env: sandboxedEnv(job.dir),
    timeout: 15_000,
  });
}

// ── Files a program saved ────────────────────────────────────────────────
const CHANGED_MAX_FILE = 4 * 1024 * 1024;
const CHANGED_MAX_TOTAL = 10 * 1024 * 1024;
const CHANGED_MAX_FILES = 40;
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const knownFiles = (files) =>
  new Map(
    files
      .filter((f) => f && typeof f.path === "string" && typeof f.content === "string")
      .map((f) => [sanitizeRelPath(f.path), hashOf(fileBytes(f))])
  );

// Runs with the session's own identity, so a planted link can only reach what
// the student's program could already read. Links are not followed anyway.
const CHANGES_HELPER = `
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { known, maxFile, maxTotal, maxFiles } = JSON.parse(fs.readFileSync(0, "utf8"));
const files = [], tooBig = [];
let total = 0, seen = 0, report = "";
// What the C++ memory checker found since the last call.
for (const name of fs.readdirSync(".").filter((n) => /^\\.studio-check\\.\\d+$/.test(n)).slice(0, 20)) try {
  const fd = fs.openSync(name, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  const part = Buffer.alloc(32768);
  if (report.length < 65536) report += part.toString("utf8", 0, fs.readSync(fd, part));
  fs.closeSync(fd);
  fs.unlinkSync(name);
} catch {}
const walk = (dir, depth) => {
  let list = [];
  try { list = fs.readdirSync(dir || ".", { withFileTypes: true }); } catch {}
  for (const e of list) {
    if (++seen > 5000) return;
    if (e.name.startsWith(".") || e.name === "__pycache__" || e.name === "node_modules") continue;
    const rel = dir ? dir + "/" + e.name : e.name;
    if (e.isDirectory()) { if (depth < 8) walk(rel, depth + 1); continue; }
    if (!e.isFile() || /\\.(o|pyc|out|exe|class)$/i.test(e.name)) continue;
    try {
      const fd = fs.openSync(rel, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const info = fs.fstatSync(fd);
        if (!info.isFile()) continue;
        if (info.size > maxFile) { if (!known[rel]) tooBig.push(rel); continue; }
        const bytes = fs.readFileSync(fd);
        if (bytes.subarray(0, 4).toString("latin1") === "\\x7fELF") continue;
        const hash = crypto.createHash("sha256").update(bytes).digest("hex");
        if (known[rel] === hash) continue;
        if (files.length >= maxFiles || total + bytes.length > maxTotal) { tooBig.push(rel); continue; }
        total += bytes.length;
        files.push({ path: rel, b64: bytes.toString("base64"), hash });
      } finally { fs.closeSync(fd); }
    } catch {}
  }
};
walk("", 0);
process.stdout.write(JSON.stringify({ files, tooBig: tooBig.slice(0, 20), report }));
`;

/** Files made or changed since the last sync or the last call. */
async function collectChanges(session) {
  const { stdout } = await execWithStdin(process.execPath, ["-e", CHANGES_HELPER], {
    stdin: JSON.stringify({ known: Object.fromEntries(session.known), maxFile: CHANGED_MAX_FILE, maxTotal: CHANGED_MAX_TOTAL, maxFiles: CHANGED_MAX_FILES }),
    uid: session.job.uid,
    cwd: session.job.dir,
    env: sandboxedEnv(session.job.dir),
    timeout: 15_000,
    maxBuffer: 2 * CHANGED_MAX_TOTAL,
  });
  const found = JSON.parse(stdout);
  for (const f of found.files) session.known.set(f.path, f.hash);
  // Say it once for each file, not after every run.
  for (const path of found.tooBig) session.known.set(path, "too big");
  return { files: found.files.map(({ path, b64 }) => ({ path, b64 })), tooBig: found.tooBig, report: found.report };
}

async function isPlainPath(root, rel) {
  let current = root;
  for (const part of rel.split("/")) {
    current = join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) return false;
    } catch {
      return true; // does not exist yet
    }
  }
  return true;
}

function findMainPath(files, mainPath) {
  const candidates = new Set(files.map((f) => sanitizeRelPath(f.path)));
  const main = sanitizeRelPath(mainPath || "");
  if (candidates.has(main)) return main;
  const base = (mainPath || "").split("/").pop();
  const byBasename = files.find((f) => sanitizeRelPath(f.path).split("/").pop() === base);
  if (byBasename) return sanitizeRelPath(byBasename.path);
  return files[0] ? sanitizeRelPath(files[0].path) : "main";
}

function truncateOutput(raw) {
  if (Buffer.byteLength(raw, "utf8") <= MAX_OUTPUT) return raw;
  return Buffer.from(raw, "utf8").subarray(0, MAX_OUTPUT).toString("utf8") + "\n\n[Output truncated]";
}

function sandboxedEnv(tempDir, extra = {}) {
  return {
    PATH: process.env.PATH || "/usr/bin:/bin",
    HOME: tempDir,
    TMPDIR: tempDir,
    LANG: "C.UTF-8",
    // Print help()/pydoc output in full instead of invoking an interactive
    // pager (less/more) that leaves the terminal stuck on a black "(END)" screen.
    PAGER: "cat",
    LESS: "-FRX",
    ...extra,
  };
}

// The C++ memory checker writes its long report to a file, which the editor
// explains, instead of filling the terminal. A leak never changes the result.
function memoryCheckEnv(dir) {
  const log = `log_path=${join(dir, ".studio-check")}`;
  return { ASAN_OPTIONS: `${log}:handle_abort=1:print_legend=0:detect_stack_use_after_return=1:quarantine_size_mb=16`, LSAN_OPTIONS: "exitcode=0", UBSAN_OPTIONS: log };
}

async function runPython(mainPath, { dir: tempDir, uid }, stdin = "") {
  const scriptPath = join(tempDir, mainPath);
  try {
    const result = await execWithStdin("python3", [scriptPath], {
      stdin,
      uid,
      cwd: tempDir,
      timeout: CODE_TIMEOUT_MS,
      env: sandboxedEnv(tempDir, { PYTHONDONTWRITEBYTECODE: "1" }),
    });
    return { output: truncateOutput(result.stdout || ""), error: result.stderr || "", exitCode: 0 };
  } catch (err) {
    if (err.killed) return { output: "", error: "Execution timed out after 15 seconds.", exitCode: 124 };
    const stderr = err.stderr || "";
    if (/\bEOFError\b/.test(stderr)) {
      return {
        output: "",
        error: "Your program asked for input but none was provided — run it in the Terminal and type the input there.",
        exitCode: err.code ?? 1,
        needsInput: true,
      };
    }
    return {
      output: truncateOutput(err.stdout || ""),
      error: stderr || `Process exited with code ${err.code ?? 1}`,
      exitCode: err.code ?? 1,
    };
  }
}

async function runCpp(sourceFiles, { dir: tempDir, uid }, stdin = "") {
  const binaryPath = join(tempDir, "program");
  try {
    await execWithStdin("g++", ["-std=c++17", "-O1", "-Wall", "-o", binaryPath, ...sourceFiles.map((f) => join(tempDir, f))], {
      uid,
      cwd: tempDir,
      timeout: 30_000,
      env: sandboxedEnv(tempDir),
    });
  } catch (err) {
    return { output: "", error: err.stderr || err.stdout || "Compilation failed.", exitCode: err.code ?? 1 };
  }
  try {
    const result = await execWithStdin(binaryPath, [], {
      stdin,
      uid,
      cwd: tempDir,
      timeout: CODE_TIMEOUT_MS,
      env: sandboxedEnv(tempDir),
    });
    return { output: truncateOutput(result.stdout || ""), error: result.stderr || "", exitCode: 0 };
  } catch (err) {
    if (err.killed) return { output: "", error: "Execution timed out after 15 seconds.", exitCode: 124 };
    return {
      output: truncateOutput(err.stdout || ""),
      error: err.stderr || `Process exited with code ${err.code ?? 1}`,
      exitCode: err.code ?? 1,
    };
  }
}

function json(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ── Figures ──────────────────────────────────────────────────────────────
// Runs the student's file as it is, so its line numbers and file names are
// right in any error, then saves the first figure it drew.
const FIGURE_RUNNER = `import os, runpy, sys
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
main = sys.argv[1]
sys.path[0] = os.path.dirname(os.path.abspath(main))
runpy.run_path(main, init_globals={"plt": plt}, run_name="__main__")
drawn = plt.get_fignums()
if not drawn:
    sys.exit("This program did not draw a figure. Use plt.plot(...) or another plt command, and don't call plt.close().")
plt.figure(drawn[0]).savefig(sys.argv[2], dpi=150, bbox_inches="tight")
`;

async function handleFigure(req, res) {
  const body = await readBody(req);
  const code = typeof body?.code === "string" ? body.code : "";
  const files = Array.isArray(body?.files) ? body.files : [];
  if (!code.trim()) return json(res, 400, { error: "Provide Python code." });
  await codeQueue(async () => {
    const job = await createJob("sandbox-fig-");
    try {
      const main = sanitizeRelPath(body.mainPath || "main.py");
      await writeProjectFiles([...files, { path: main, content: code }], job.dir, job.uid);
      const png = ".studio-figure.png";
      await execWithStdin("python3", ["-c", FIGURE_RUNNER, main, join(job.dir, png)], {
        uid: job.uid,
        cwd: job.dir,
        timeout: 30_000,
        env: sandboxedEnv(job.dir, { MPLBACKEND: "Agg", MPLCONFIGDIR: join(job.dir, ".mpl") }),
      });
      killUid(job.uid);
      json(res, 200, { png: (await readJobFile(job.dir, png)).toString("base64") });
    } catch (err) {
      const error = err.killed ? "The program took too long to draw the figure (over 30 seconds)." : err.stderr || err.message || "Figure generation failed.";
      json(res, 200, { error: error.slice(-4000) });
    } finally {
      await destroyJob(job);
    }
  });
}

// ── Live results ─────────────────────────────────────────────────────────
// Runs a file as it is, then reads the variables the paper asked for and
// writes them as LaTeX. Figures left open are saved where the paper wants them.
const RESULTS_RUNNER = `import json, math, os, sys, types
job = json.load(sys.stdin)
sys.stdin = open(os.devnull)
main = job["path"]
sys.argv = [main]
sys.path[0] = os.path.dirname(os.path.abspath(main))
program = types.ModuleType("__main__")
program.__file__ = main
sys.modules["__main__"] = program
with open(main, encoding="utf-8") as f:
    code = compile(f.read(), main, "exec")
try:
    exec(code, program.__dict__)
except SystemExit as stop:
    if stop.code not in (None, 0):
        raise

SPECIAL = {"\\\\": r"\\textbackslash{}", "~": r"\\textasciitilde{}", "^": r"\\textasciicircum{}"}
def text(s):
    return "".join(SPECIAL.get(c, "\\\\" + c if c in "&%$#_{}" else c) for c in " ".join(str(s).split()))

def show(v, digits):
    if hasattr(v, "item") and getattr(v, "size", 1) == 1:
        v = v.item()
    if v is None or v != v:
        return "--"
    if isinstance(v, bool) or isinstance(v, str):
        return text(v)
    if isinstance(v, int) and not digits:
        return str(v)
    try:
        n = float(v)
    except (TypeError, ValueError):
        if hasattr(v, "__len__") or hasattr(v, "__iter__"):
            raise ValueError("holds many values, and the paper needs one")
        return text(v)
    if math.isinf(n):
        return r"\\ensuremath{%s\\infty}" % ("-" if n < 0 else "")
    if digits:
        out = "%.*f" % (int(digits), n)
    elif n == 0 or abs(n) >= 1:
        out = ("%.2f" % n).rstrip("0").rstrip(".")
    elif abs(n) >= 0.001:
        out = "%.3g" % n
    else:
        base, power = ("%.2e" % n).split("e")
        return r"\\ensuremath{%s\\times 10^{%d}}" % (base, int(power))
    return r"\\ensuremath{%s}" % out if out.startswith("-") else out

def table(v, digits):
    if hasattr(v, "to_frame") and not hasattr(v, "columns"):
        v = v.to_frame()
    if hasattr(v, "columns") and hasattr(v, "itertuples"):
        # Row numbers mean nothing to a reader; named rows do.
        plain = v.index.name is None and getattr(getattr(v.index, "dtype", None), "kind", "") in "iu"
        if not plain:
            v = v.reset_index()
            v.columns = ["" if str(c) in ("index", "level_0") else c for c in v.columns]
        head = [" ".join(map(str, c)).strip() if isinstance(c, tuple) else c for c in v.columns]
        rows = [list(r) for r in v.itertuples(index=False, name=None)]
    elif isinstance(v, dict):
        lists = v and all(isinstance(x, (list, tuple)) or hasattr(x, "tolist") for x in v.values())
        head = list(v) if lists else None
        rows = [list(r) for r in zip(*v.values())] if lists else [[k, x] for k, x in v.items()]
    else:
        v = v.tolist() if hasattr(v, "tolist") else list(v)
        if v and isinstance(v[0], dict):
            head = list(v[0])
            rows = [[r.get(k) for k in head] for r in v]
        else:
            head = None
            rows = [list(r) if isinstance(r, (list, tuple)) else [r] for r in v]
    if not rows:
        raise ValueError("is an empty table")
    if len(rows) > 100:
        raise ValueError("has %d rows, and a table in the paper can have 100. Use head() to pick some" % len(rows))
    wide = max(map(len, rows))
    if wide > 20:
        raise ValueError("has %d columns, and a table in the paper can have 20" % wide)
    def number(x):
        return not isinstance(x, (str, bool)) and x is not None and hasattr(x, "__float__")
    align = "".join("r" if all(number(r[i]) or r[i] is None for r in rows if i < len(r)) else "l" for i in range(wide))
    line = lambda cells: " & ".join(cells) + r" \\\\ "
    body = "".join(line([show(c, digits) for c in r]) for r in rows)
    top = line([text(h) for h in head]) + r"\\hline " if head else ""
    return r"\\begin{tabular}{%s}\\hline %s%s\\hline\\end{tabular}" % (align, top, body)

values, failed = [], []
for want in job["values"]:
    name = want["variable"]
    try:
        if name not in program.__dict__:
            raise ValueError("was not set when the program finished. Set it outside any function")
        made = (table if want["table"] else show)(program.__dict__[name], want["digits"])
        values.append({"key": want["key"], "digits": want["digits"], "table": want["table"], "text": made})
    except Exception as error:
        failed.append({"path": main, "key": want["key"], "error": "%s %s." % (name, str(error).rstrip("."))})
if job["figures"]:
    import matplotlib.pyplot as plt
    drawn = plt.get_fignums()
    for fig in job["figures"]:
        if fig["index"] < len(drawn):
            os.makedirs(os.path.dirname(fig["path"]) or ".", exist_ok=True)
            plt.figure(drawn[fig["index"]]).savefig(fig["path"], dpi=150, bbox_inches="tight")
        else:
            failed.append({"path": main, "error": "%s did not draw the figure %s." % (main, fig["path"])})
with open(".studio-results.json", "w") as f:
    json.dump({"values": values, "failed": failed}, f)
`;
const RESULTS_TIMEOUT_MS = 60_000;

async function handleResults(req, res) {
  const body = await readBody(req);
  const files = Array.isArray(body?.files) ? body.files : [];
  const text = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
  const scripts = (Array.isArray(body?.scripts) ? body.scripts : [])
    .filter((s) => typeof s?.path === "string" && /\.py$/i.test(s.path))
    .slice(0, 10)
    .map((s) => ({
      path: sanitizeRelPath(s.path),
      values: (Array.isArray(s.values) ? s.values : []).slice(0, 300).map((v) => ({
        key: text(v?.key), variable: text(v?.variable), digits: /^\d{1,2}$/.test(v?.digits) ? v.digits : "", table: Boolean(v?.table),
      })),
      figures: (Array.isArray(s.figures) ? s.figures : []).slice(0, 30).map((f) => ({ path: sanitizeRelPath(text(f?.path)), index: Math.max(0, Number(f?.index) || 0) })),
    }));
  if (!scripts.length) return json(res, 400, { error: "Provide the Python files to run." });
  await codeQueue(async () => {
    const job = await createJob("sandbox-results-");
    try {
      for (const folder of Array.isArray(body.folders) ? body.folders : []) {
        const safe = typeof folder === "string" ? sanitizePath(folder) : null;
        if (safe) await mkdir(join(job.dir, safe), { recursive: true });
      }
      await writeProjectFiles(files, job.dir, job.uid);
      const values = [];
      const failed = [];
      for (const script of scripts) {
        try {
          await rm(join(job.dir, ".studio-results.json"), { force: true });
          await execWithStdin("python3", ["-c", RESULTS_RUNNER], {
            stdin: JSON.stringify(script),
            uid: job.uid,
            cwd: job.dir,
            timeout: RESULTS_TIMEOUT_MS,
            env: sandboxedEnv(job.dir, { MPLBACKEND: "Agg", MPLCONFIGDIR: join(job.dir, ".mpl"), PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" }),
          });
          const found = JSON.parse((await readJobFile(job.dir, ".studio-results.json", 4 * 1024 * 1024)).toString("utf8"));
          values.push(...found.values);
          failed.push(...found.failed);
        } catch (err) {
          const error = err.killed ? `${script.path} took longer than ${RESULTS_TIMEOUT_MS / 1000} seconds.` : err.stderr || `${script.path} stopped before it finished.`;
          failed.push({ path: script.path, error: error.slice(-4000) });
        }
      }
      const changed = await collectChanges({ job, known: knownFiles(files) });
      killUid(job.uid);
      json(res, 200, { values, failed, ...changed });
    } finally {
      await destroyJob(job);
    }
  });
}

// ── Export ───────────────────────────────────────────────────────────────
const EXPORT_ARGS = {
  docx: ["-t", "docx", "-o", ".studio-export.docx"],
  md: ["-t", "markdown-citations-raw_html-native_divs-native_spans-raw_attribute-fenced_divs-bracketed_spans-link_attributes-header_attributes", "--wrap=none", "-o", ".studio-export.md"],
};

async function handleExport(req, res) {
  const body = await readBody(req);
  const target = Object.hasOwn(EXPORT_ARGS, String(body?.format)) ? EXPORT_ARGS[body.format] : null;
  const root = sanitizePath(body?.rootFile || "");
  if (!target || !root || !/\.tex$/i.test(root) || !Array.isArray(body.files)) {
    return json(res, 400, { error: "format, rootFile and files are required." });
  }
  await latexQueue(async () => {
    const job = await createJob("sandbox-export-");
    try {
      await writeProjectFiles(body.files, job.dir, job.uid);
      const run = (extra) =>
        execWithStdin("pandoc", ["-f", "latex", "-s", ...extra, ...target, "--", root], {
          uid: job.uid, cwd: job.dir, timeout: 60_000, env: sandboxedEnv(job.dir), cpu: 60, maxBuffer: 256 * 1024,
        });
      let result;
      let references = true;
      try {
        result = await run(["--citeproc"]);
      } catch (err) {
        if (err.killed || err.code === "ENOENT") throw err;
        // A mistake in the .bib file must not stop the whole export.
        references = false;
        result = await run([]);
      }
      killUid(job.uid);
      const file = await readJobFile(job.dir, target.at(-1));
      const missing = [...result.stderr.matchAll(/Could not (?:fetch resource|determine image size for) '?"?([^\s'":]+)/g)].map((m) => m[1]);
      json(res, 200, { file: file.toString("base64"), references, missing: [...new Set(missing)] });
    } catch (err) {
      const error = err.killed ? "The export took too long." : err.code === "ENOENT" ? "The export tool is not installed on the server." : (err.stderr || err.message || "Export failed.");
      json(res, 200, { error: error.slice(-2000) });
    } finally {
      await destroyJob(job);
    }
  });
}

// Read a job's output file without following a symlink out of its directory.
async function readJobFile(dir, name, max = 100 * 1024 * 1024) {
  const full = join(dir, name);
  const info = await lstat(full);
  if (!info.isFile() || info.size > max) throw new Error(`${name} is not a readable output file.`);
  return readFile(full);
}

// ── LaTeX ────────────────────────────────────────────────────────────────
// buildKey (optional) names a persistent build dir so latexmk can reuse its
// work. Each key has a stable uid derived from it, so projects stay separate.
const LATEX_ROOT = process.env.SANDBOX_LATEX_DIR || join(tmpdir(), "sandbox-latex");
const TEXMF_SHARED = process.env.SANDBOX_TEXMF_DIR || join(tmpdir(), "sandbox-texmf");
const LATEX_ENGINES = {
  latexmk: (root, program) => ["latexmk", [{ xelatex: "-pdfxe", lualatex: "-pdflua" }[program] ?? "-pdf", "-outdir=.", "-auxdir=.", "-synctex=1", "-interaction=nonstopmode", "-file-line-error", root]],
  tectonic: (root) => ["tectonic", ["--keep-logs", "--outdir", ".", root]],
};
// Lets a paper use the font files in its own project by name.
async function fontSettings(dir, files) {
  if (!files.some((f) => typeof f?.path === "string" && /\.(ttf|otf)$/i.test(f.path))) return {};
  const conf = join(dir, ".studio-fonts.conf");
  const system = process.env.FONTCONFIG_FILE || "/etc/fonts/fonts.conf";
  await rm(conf, { force: true });
  await writeFile(conf, `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><include ignore_missing="yes">${system}</include><dir>${dir}</dir></fontconfig>`, { mode: 0o644 });
  return { FONTCONFIG_FILE: conf, OSFONTDIR: dir };
}
const STUB_EXT = /\.(nav|toc|snm|out|vrb)$/i;

// Two different projects must never share a uid, so hash collisions probe on.
const buildUids = new Map();
const buildUidOwners = new Map();
function buildUid(key) {
  if (!IS_ROOT) return null;
  if (buildUids.has(key)) return buildUids.get(key);
  let slot = createHash("sha256").update(key).digest().readUInt32BE(0) % BUILD_UID_COUNT;
  while (buildUidOwners.has(slot) && buildUidOwners.get(slot) !== key) slot = (slot + 1) % BUILD_UID_COUNT;
  buildUidOwners.set(slot, key);
  buildUids.set(key, BUILD_UID_BASE + slot);
  return BUILD_UID_BASE + slot;
}

const buildLocks = new Map();
async function withLock(key, fn) {
  const previous = buildLocks.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(fn);
  buildLocks.set(key, current);
  try {
    return await current;
  } finally {
    if (buildLocks.get(key) === current) buildLocks.delete(key);
  }
}

// ── Quick updates while typing ───────────────────────────────────────────
// A full build runs the whole paper several times and loads every package each
// time. While someone types, one pass is enough: the numbers and references
// come from the last build, and the packages come from a saved copy of the
// loaded preamble (a TeX "format").
//
// buildStates: what is known about each persistent build dir.
//   force      a quick update replaced the PDF, so latexmk must not trust it
//   unsettled  references, contents or bibliography may be out of date
//   preamble   the saved preamble (see preparePreamble)
const buildStates = new Map();
function buildState(key) {
  // After a restart nothing is known, so assume the worst.
  if (!buildStates.has(key)) buildStates.set(key, { force: true, unsettled: true, preamble: null });
  return buildStates.get(key);
}

const TEX_ARGS = ["-synctex=1", "-interaction=nonstopmode", "-file-line-error"];
const PREAMBLE_DIR = "studio-fmt";
const HELPER_EXT = /\.(aux|toc|lof|lot|loa|lol|out|nav|snm|bcf)$/i;

// The files LaTeX writes for its own next pass.
async function helperFiles(dir, prefix = "") {
  const found = new Map();
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true }).catch(() => [])) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name === PREAMBLE_DIR || entry.name.startsWith(".")) continue;
      for (const [name, bytes] of await helperFiles(dir, rel)) found.set(name, bytes);
    } else if (entry.isFile() && HELPER_EXT.test(entry.name)) {
      const bytes = await readJobFile(dir, rel).catch(() => null);
      if (bytes) found.set(rel, bytes);
    }
  }
  return found;
}

// A pass that failed or was stopped leaves half-written helper files, which
// would break the next pass. Put the last good ones back.
async function restoreHelpers(job, before) {
  for (const [rel, bytes] of before) {
    if (!(await isPlainPath(job.dir, rel))) continue;
    await writeFile(join(job.dir, rel), bytes);
    if (job.uid != null) await lchown(join(job.dir, rel), job.uid, job.uid);
  }
}

// A saved preamble leaves out some \providecommand lines; they carry no numbers.
const helperText = (bytes) => bytes?.toString("latin1").replace(/^\\providecommand.*\n/gm, "") ?? "";
function helpersChanged(before, after) {
  return [...after].some(([rel, bytes]) => helperText(bytes) !== helperText(before.get(rel)));
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

// Everything before \begin{document}, when that starts a line of its own.
function preambleOf(source) {
  const at = /^[^%\n]*\\begin\s*\{document\}/m.exec(source);
  return at && /^[ \t]*\\begin\{document\}/.test(at[0]) ? source.slice(0, at.index) : null;
}

async function preambleKey(dir, text, deps) {
  const parts = [text];
  for (const rel of deps) parts.push(rel, sha256(await readJobFile(dir, rel).catch(() => "")));
  return sha256(JSON.stringify(parts));
}

// Returns the arguments that load the saved preamble, or [] to load packages
// the usual way. Only pdfLaTeX can save one: the others cannot store fonts.
async function preparePreamble(job, state, rootFile, base, program, options) {
  if (program !== "pdflatex" || !/^[\w][\w./-]*$/.test(rootFile)) return [];
  const text = preambleOf(await readJobFile(job.dir, rootFile).then((b) => b.toString("latin1")).catch(() => ""));
  if (text == null) return [];
  const load = [`-fmt=${PREAMBLE_DIR}/${base}`];
  const saved = state.preamble;
  const key = await preambleKey(job.dir, text, saved?.deps ?? []);
  if (saved?.key === key) {
    if (saved.bad) return [];
    if (saved.built) return load;
  } else if (saved) {
    // The preamble is being edited: save it once it stops changing.
    state.preamble = { key, deps: saved.deps, built: false };
    return [];
  }
  const out = join(job.dir, PREAMBLE_DIR);
  await rm(out, { recursive: true, force: true });
  await mkdir(out);
  if (job.uid != null) await chown(out, job.uid, job.uid);
  try {
    await execWithStdin("pdflatex", ["-ini", "-recorder", "-interaction=nonstopmode", "-halt-on-error", `-jobname=${base}`, `-output-directory=${PREAMBLE_DIR}`, "&pdflatex", "mylatexformat.ltx", rootFile], options);
    await stat(join(out, `${base}.fmt`));
  } catch {
    if (!options.signal?.aborted) state.preamble = { key, deps: saved?.deps ?? [], bad: true };
    return [];
  }
  // The project's own files that the preamble read: a change in one of them
  // means saving it again.
  const record = await readJobFile(job.dir, `${PREAMBLE_DIR}/${base}.fls`).then((b) => b.toString()).catch(() => "");
  const read = [...record.matchAll(/^INPUT (.+)$/gm)].map((m) => m[1].replace(/^\.\//, ""));
  const deps = [...new Set(read)].filter((rel) => !rel.startsWith("/") && !rel.split("/").includes("..") && rel !== rootFile && !rel.startsWith(`${PREAMBLE_DIR}/`)).sort();
  state.preamble = { key: await preambleKey(job.dir, text, deps), deps, built: true, proven: false };
  return load;
}

const errorLines = (log) => (log.match(/^(?:!|\S+:\d+:) .*$/gm) ?? []).join("\n");

// One pass over the paper. Answers { failure, settled }.
async function quickPass(job, state, rootFile, base, program, options) {
  const before = await helperFiles(job.dir);
  const pass = (extra) => execWithStdin(program, [...extra, ...TEX_ARGS, rootFile], options).then(() => null, (err) => err);
  const log = () => readJobFile(job.dir, `${base}.log`).then((b) => b.toString("latin1")).catch(() => "");
  state.force = true;
  const preamble = await preparePreamble(job, state, rootFile, base, program, options);
  let failure = await pass(preamble);
  if (preamble.length && !state.preamble.proven && !options.signal?.aborted) {
    if (failure) {
      // Is the mistake in the paper, or does this preamble not survive saving?
      const withSaved = errorLines(await log());
      await restoreHelpers(job, before);
      failure = await pass([]);
      if (!failure || errorLines(await log()) !== withSaved) state.preamble.bad = true;
    }
    if (!options.signal?.aborted) state.preamble.proven = true;
  }
  if (failure) {
    await restoreHelpers(job, before);
    state.unsettled = true;
  } else if (helpersChanged(before, await helperFiles(job.dir))) {
    state.unsettled = true;
  }
  return { failure, settled: !state.unsettled };
}

// Aborts when the caller goes away: it pressed Stop, or typed something new.
function goneSignal(res) {
  const controller = new AbortController();
  res.on("close", () => { if (!res.writableFinished) controller.abort(); });
  return controller.signal;
}

async function handleLatex(req, res) {
  const body = await readBody(req);
  const engine = LATEX_ENGINES[body?.engine];
  const rootFile = sanitizePath(body?.rootFile || "");
  if (!engine || !rootFile || !/\.tex$/i.test(rootFile) || !Array.isArray(body.files)) {
    return json(res, 400, { error: "engine, rootFile and files are required." });
  }
  const key = /^[a-f0-9]{64}$/.test(body.buildKey || "") ? body.buildKey : null;
  const signal = goneSignal(res);
  const work = () => latexQueue(async () => {
    if (signal.aborted) return;
    let job;
    const base = rootFile.split("/").pop().replace(/\.tex$/i, "");
    const quick = Boolean(body.quick && key && body.engine === "latexmk");
    // A quick update builds on an earlier full build.
    if (quick && (body.fresh || !(await stat(join(LATEX_ROOT, key, `${base}.aux`)).catch(() => null)))) {
      return json(res, 200, { needsFull: true });
    }
    if (key && body.fresh) buildStates.delete(key);
    const state = key ? buildState(key) : null;
    if (key) {
      const dir = join(LATEX_ROOT, key);
      await mkdir(LATEX_ROOT, { recursive: true, mode: 0o711 });
      if (body.fresh) await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true, mode: 0o700 });
      job = { uid: buildUid(key), dir, keep: true };
    } else {
      job = await createJob("sandbox-tex-");
    }
    try {
      killUid(job.uid);
      // Large files that are already here come as a checksum only.
      for (const file of body.files) {
        if (typeof file?.sha256 !== "string") continue;
        const rel = typeof file.path === "string" ? sanitizePath(file.path) : null;
        const here = rel && (await isPlainPath(job.dir, rel)) ? await readJobFile(job.dir, rel).catch(() => null) : null;
        if (!here || sha256(here) !== file.sha256) return json(res, 200, { needsFiles: true });
      }
      for (const file of body.files) {
        const rel = typeof file?.path === "string" ? sanitizePath(file.path) : null;
        if (!rel || typeof file.b64 !== "string" || !(await isPlainPath(job.dir, rel))) continue;
        const full = join(job.dir, rel);
        const bytes = Buffer.from(file.b64, "base64");
        const existing = await readFile(full).catch(() => null);
        // Unchanged files keep their mtime so latexmk can skip work, and an
        // empty placeholder never replaces a table of contents already built.
        if (existing && (existing.equals(bytes) || (!bytes.length && STUB_EXT.test(rel)))) continue;
        await mkdir(dirname(full), { recursive: true });
        await writeFile(full, bytes);
        // Only latexmk runs the tools that read a bibliography or an index.
        if (state && /\.(bib|bst|bbx|cbx|ist|latexmkrc)$/i.test(rel)) state.unsettled = true;
      }
      const fonts = await fontSettings(job.dir, body.files);
      await chownTree(job.dir, job.uid);

      const program = ["xelatex", "lualatex"].includes(body.program) ? body.program : "pdflatex";
      const env = sandboxedEnv(job.dir, {
        TEXMFHOME: TEXMF_SHARED,
        TEXMFVAR: join(job.dir, ".texmf-var"),
        ...fonts,
        openout_any: "p",
        max_print_line: "1000",
      });
      const options = { uid: job.uid, cwd: job.dir, env, timeout: 300_000, maxBuffer: 4 * 1024 * 1024, cpu: 300, nproc: 128, signal };
      let failure = null;
      let settled = true;
      const before = state && !quick ? await helperFiles(job.dir) : null;
      try {
        if (quick) {
          ({ failure, settled } = await quickPass(job, state, rootFile, base, program, options));
        } else {
          const [command, args] = engine(rootFile, program);
          await execWithStdin(command, state?.force && command === "latexmk" ? ["-g", ...args] : args, options);
        }
      } catch (err) {
        if (err.code === "ENOENT" || err.code === 127 || /failed to execute|No such file or directory/.test(err.stderr || "") && !err.stdout) {
          return json(res, 200, { missingEngine: true });
        }
        failure = err;
      }
      // latexmk stops after one pass when something is wrong. One more pass then
      // picks up the table of contents and references just written. After a
      // clean run latexmk has already done every pass the paper needs.
      if (failure && !quick && body.engine === "latexmk") {
        await execWithStdin(program, [...TEX_ARGS, rootFile], options).catch(() => {});
      }
      killUid(job.uid);
      if (signal.aborted) {
        if (before) await restoreHelpers(job, before);
        if (state) state.force = state.unsettled = true;
        return;
      }
      if (state && !quick) state.force = state.unsettled = false;
      const read = (name) => readJobFile(job.dir, name).then((b) => b.toString("base64")).catch(() => null);
      json(res, 200, {
        pdf: await read(`${base}.pdf`),
        log: await read(`${base}.log`),
        synctex: await read(`${base}.synctex.gz`),
        failed: Boolean(failure),
        settled,
        stdout: (failure?.stdout || "").slice(-20_000),
        stderr: (failure?.killed ? "The compile ran out of time.\n" : "") + (failure?.stderr || "").slice(-20_000),
      });
    } finally {
      killUid(job.uid);
      if (!job.keep) await destroyJob(job);
    }
  });
  await (key ? withLock(key, work) : work());
}

// Remove LaTeX build dirs nobody has used for a week.
async function pruneBuilds() {
  const cutoff = Date.now() - 7 * 86_400_000;
  for (const name of await readdir(LATEX_ROOT).catch(() => [])) {
    if (buildLocks.has(name)) continue;
    const info = await stat(join(LATEX_ROOT, name)).catch(() => null);
    if (!info || info.mtimeMs >= cutoff) continue;
    buildStates.delete(name);
    await rm(join(LATEX_ROOT, name), { recursive: true, force: true }).catch(() => {});
  }
}
setInterval(() => void pruneBuilds(), 6 * 3_600_000).unref();

async function handleLatexInstall(req, res) {
  const body = await readBody(req);
  const pkg = String(body?.pkg || "");
  if (!/^[a-z0-9][a-z0-9_-]{0,60}$/i.test(pkg)) return json(res, 400, { error: "Invalid package name." });
  await withLock("latex-install", async () => {
    // Installed packages are written by a dedicated user and only read by jobs.
    await mkdir(TEXMF_SHARED, { recursive: true, mode: 0o755 });
    if (IS_ROOT) await chown(TEXMF_SHARED, INSTALL_UID, INSTALL_UID);
    const uid = IS_ROOT ? INSTALL_UID : null;
    const env = sandboxedEnv(TEXMF_SHARED, { TEXMFHOME: TEXMF_SHARED });
    const run = (args, timeout = 240_000) =>
      execWithStdin("tlmgr", args, { uid, cwd: TEXMF_SHARED, env, timeout, maxBuffer: 1024 * 1024, cpu: 240, nproc: 128 });
    const failures = [];
    await run(["init-usertree"], 60_000).catch(() => {});
    const year = await run(["--version"], 20_000)
      .then((r) => /TeX Live\s+(\d{4})/i.exec(r.stdout + r.stderr)?.[1])
      .catch(() => null);
    const repos = [null, year ? `https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/${year}/tlnet-final` : null];
    for (const [index, repo] of repos.entries()) {
      if (index && !repo) continue;
      try {
        await run(["--usermode", ...(repo ? ["--repository", repo] : []), "install", pkg]);
        return json(res, 200, { ok: true });
      } catch (err) {
        failures.push(`tlmgr install ${pkg}: ${(err.stderr || err.stdout || err.message).trim().split("\n").slice(-4).join("\n")}`);
        if (!/older than remote repository/i.test(failures[0])) break;
      }
    }
    json(res, 200, { ok: false, detail: failures.join("\n") });
  });
}

async function handle(req, res) {
  if (req.method !== "POST") {
    json(res, 404, { error: "not found" });
    return;
  }
  if (!authorized(req)) {
    json(res, 401, { error: "unauthorized" });
    return;
  }

  if (req.url === "/figure") return handleFigure(req, res);
  if (req.url === "/export") return handleExport(req, res);
  if (req.url === "/results") return handleResults(req, res);
  if (req.url === "/latex") return handleLatex(req, res);
  if (req.url === "/latex-install") return handleLatexInstall(req, res);

  if (req.url === "/run") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });

    const command = String(body.command || "").trim();
    const files = Array.isArray(body.files) ? body.files : [];
    const folders = Array.isArray(body.folders) ? body.folders : [];
    const stdin = typeof body.stdin === "string" ? body.stdin : "";

    // No shell is involved (execFile), so pipes/redirects would be passed as
    // literal arguments and fail confusingly. Reject them with a clear message.
    if (/[|;&<>`]|\$\(/.test(command)) {
      return json(res, 403, { error: "Pipes, redirects and shell operators aren't supported here — run one command at a time." });
    }

    const argv = splitCommand(command);
    const full = argv[0] || "";
    const name = full.split("/").pop() || full;

    if (!name || !ALLOWED.has(name)) {
      return json(res, 403, { error: `Command "${name}" is not allowed.` });
    }

    await codeQueue(async () => {
    const job = await createJob("sandbox-cmd-");
    const tempDir = job.dir;
    try {
      for (const folder of folders) {
        if (typeof folder === "string") {
          const safe = sanitizePath(folder);
          if (safe) await mkdir(join(tempDir, safe), { recursive: true });
        }
      }
      await writeProjectFiles(files, tempDir, job.uid);
      try {
        const result = await execWithStdin(name, argv.slice(1), {
          stdin,
          uid: job.uid,
          cwd: tempDir,
          timeout: TIMEOUT_MS,
          env: sandboxedEnv(tempDir),
        });
        json(res, 200, { exitCode: 0, stdout: result.stdout.slice(0, MAX_OUTPUT), stderr: result.stderr.slice(0, MAX_OUTPUT) });
      } catch (err) {
        const stderr = (err.stderr || "").slice(0, MAX_OUTPUT);
        json(res, 200, {
          exitCode: typeof err.code === "number" ? err.code : 1,
          killed: Boolean(err.killed),
          stdout: (err.stdout || "").slice(0, MAX_OUTPUT),
          stderr: /\bEOFError\b/.test(stderr)
            ? "Your program asked for input but none was provided — type it in the stdin line and run again."
            : stderr,
          needsInput: /\bEOFError\b/.test(stderr),
        });
      }
    } finally {
      await destroyJob(job);
    }
    });
    return;
  }

  // Interactive terminal: a real minimal bash shell. We run `script` to
  // allocate a PTY so bash prints its prompt, echoes input, and hands stdin to
  // foreground programs like a normal terminal. The sandbox container is
  // isolated (non-root, no secrets, no database, no internet) — that isolation
  // is the safety boundary, replacing the per-command allowlist used elsewhere.
  if (req.url === "/term") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });

    const files = Array.isArray(body.files) ? body.files : [];
    const folders = Array.isArray(body.folders) ? body.folders : [];

    const job = await createJob("sandbox-term-");
    const tempDir = job.dir;
    for (const folder of folders) {
      if (typeof folder === "string") {
        const safe = sanitizePath(folder);
        if (safe) await mkdir(join(tempDir, safe), { recursive: true });
      }
    }
    await writeProjectFiles(files, tempDir, job.uid);

    const [bin, argv] = limited(job.uid, "script", ["-q", "-e", "-c", "bash --noprofile --norc", "/dev/null"], { cpu: 600, nproc: 96 });
    const child = spawn(bin, argv, {
      ...identity(job.uid),
      cwd: tempDir,
      env: sandboxedEnv(tempDir, { PS1: "$ ", HOME: tempDir, TERM: "xterm-256color", ...memoryCheckEnv(tempDir) }),
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });

    const id = randomBytes(8).toString("hex");
    const session = {
      child,
      job,
      known: knownFiles(files),
      running: true,
      exitCode: null,
      output: "",
      // How much output has been let go to keep the buffer small.
      dropped: 0,
      idleTimer: null,
      cleanupTimer: null,
    };
    const add = (text) => appendTermOutput(session, text);
    child.stdout.setEncoding("utf8").on("data", add);
    child.stderr.setEncoding("utf8").on("data", add);
    child.stdin.on("error", () => {});
    child.on("error", (err) => {
      add(`${err.message}\n`);
      session.running = false;
      session.exitCode = 1;
    });
    child.on("close", (code) => {
      session.running = false;
      session.exitCode = code ?? 0;
      if (session.idleTimer) clearTimeout(session.idleTimer);
      session.cleanupTimer = setTimeout(() => cleanupTermSession(id), 60_000);
    });
    termSessions.set(id, session);
    armTermIdle(id);
    return json(res, 200, { sessionId: id });
  }

  if (req.url === "/term/stdin") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });
    const id = String(body.sessionId || "");
    const s = termSessions.get(id);
    if (!s) return json(res, 404, { error: "Session not found or expired." });
    if (!s.running) return json(res, 200, { ok: true, closed: true });
    const data = typeof body.data === "string" ? body.data : "";
    s.child.stdin.write(data);
    armTermIdle(id);
    return json(res, 200, { ok: true });
  }

  if (req.url === "/term/files") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });
    const id = String(body.sessionId || "");
    const s = termSessions.get(id);
    if (!s) return json(res, 404, { error: "Session not found or expired." });
    const files = Array.isArray(body.files) ? body.files : [];
    const folders = Array.isArray(body.folders) ? body.folders : [];
    await syncIntoLiveJob(files, folders, s.job);
    for (const [path, hash] of knownFiles(files)) s.known.set(path, hash);
    armTermIdle(id);
    return json(res, 200, { ok: true });
  }

  if (req.url === "/term/poll") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });
    const id = String(body.sessionId || "");
    const s = termSessions.get(id);
    if (!s) return json(res, 404, { error: "Session not found or expired." });
    return json(res, 200, {
      running: s.running,
      exitCode: s.exitCode,
      ...readTermOutput(s, body.since),
    });
  }

  if (req.url === "/term/changes") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });
    const s = termSessions.get(String(body.sessionId || ""));
    if (!s) return json(res, 404, { error: "Session not found or expired." });
    return json(res, 200, await collectChanges(s));
  }

  if (req.url === "/term/kill") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });
    const id = String(body.sessionId || "");
    const s = termSessions.get(id);
    if (s) {
      if (s.running) {
        killTree(s.child.pid);
      }
      cleanupTermSession(id);
    }
    return json(res, 200, { ok: true });
  }

  if (req.url === "/code") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });

    const language = body.language;
    const files = Array.isArray(body.files) ? body.files : [];
    const mainPath = body.mainPath || "";
    const stdin = typeof body.stdin === "string" ? body.stdin : "";

    if (language !== "python" && language !== "cpp") {
      return json(res, 400, { error: "Language must be 'python' or 'cpp'." });
    }
    if (!files.length) return json(res, 400, { error: "Provide at least one source file." });

    await codeQueue(async () => {
    const job = await createJob("sandbox-code-");
    try {
      await writeProjectFiles(files, job.dir, job.uid);
      const main = findMainPath(files, mainPath);

      const sourceText = files.map((f) => f.content || "").join("\n");
      const usesStdin = /\binput\s*\(/.test(sourceText) || /cin\s*>>/.test(sourceText) || /\bscanf\s*\(/.test(sourceText);

      let result;
      if (language === "python") {
        result = await runPython(main, job, stdin);
      } else {
        const sourceFiles = files
          .map((f) => sanitizeRelPath(f.path))
          .filter((p) => /\.(cpp|cc|cxx|c)$/i.test(p));
        const sources = sourceFiles.includes(main) ? sourceFiles : [main, ...sourceFiles];
        result = await runCpp(sources, job, stdin);
      }
      // A program that reads stdin but was given none either crashes (Python
      // EOFError, already handled) or fails silently (C++ cin/scanf leaves the
      // stream in a fail state and the variable uninitialised). Flag both so the
      // client can explain instead of showing a wrong answer.
      if (usesStdin && !stdin) {
        result.needsInput = true;
        if (language === "cpp" && !result.output && !result.error) {
          result.error = "Your program reads input (cin/scanf) but none was provided — run it in the Terminal and type the input there.";
        }
      }
      json(res, 200, result);
    } finally {
      await destroyJob(job);
    }
    });
    return;
  }

  // Unit-test grading: pytest (Python) or doctest (C++). Writes the student's
  // files plus a hidden test file, then runs the test runner and returns its
  // exit code + output.
  if (req.url === "/test") {
    const body = await readBody(req);
    if (body === null) return json(res, 400, { error: "invalid json" });

    const mode = body.mode;
    const files = Array.isArray(body.files) ? body.files : [];
    const testFilePath = body.testFilePath || "";
    const testFileContent = body.testFileContent || "";

    if ((mode !== "pytest" && mode !== "doctest") || !testFilePath || !testFileContent) {
      return json(res, 400, { error: "mode, testFilePath and testFileContent are required." });
    }

    await codeQueue(async () => {
    const job = await createJob("sandbox-test-");
    const { dir: tempDir, uid } = job;
    try {
      const safeTest = sanitizeRelPath(testFilePath);
      // The hidden test is written last so a submission cannot replace it.
      await writeProjectFiles([...files, { path: safeTest, content: testFileContent }], tempDir, uid);

      let result;
      if (mode === "pytest") {
        try {
          const r = await execWithStdin("python3", ["-m", "pytest", safeTest, "-q", "--tb=short", "-p", "no:cacheprovider"], {
            uid,
            cwd: tempDir,
            timeout: CODE_TIMEOUT_MS,
            env: sandboxedEnv(tempDir, { PYTHONDONTWRITEBYTECODE: "1" }),
          });
          result = { output: truncateOutput(r.stdout || ""), error: r.stderr || "", exitCode: 0 };
        } catch (err) {
          result = { output: truncateOutput(err.stdout || ""), error: err.stderr || err.stdout || "Tests failed.", exitCode: err.code ?? 1 };
        }
      } else {
        // doctest (C++): compile the test file (which includes the student's
        // solution) with doctest.h, then run the binary.
        const binaryPath = join(tempDir, "program");
        try {
          await execWithStdin("g++", ["-std=c++17", "-O1", "-I", "/doctest", "-o", binaryPath, safeTest], {
            uid,
            cwd: tempDir,
            timeout: 30_000,
            env: sandboxedEnv(tempDir),
          });
        } catch (err) {
          result = { output: "", error: err.stderr || err.stdout || "Compilation failed.", exitCode: err.code ?? 1 };
        }
        if (!result) {
          try {
            const r = await execWithStdin(binaryPath, [], { uid, cwd: tempDir, timeout: CODE_TIMEOUT_MS, env: sandboxedEnv(tempDir) });
            result = { output: truncateOutput(r.stdout || ""), error: r.stderr || "", exitCode: 0 };
          } catch (err) {
            result = { output: truncateOutput(err.stdout || ""), error: err.stderr || `Tests failed (${err.code ?? 1}).`, exitCode: err.code ?? 1 };
          }
        }
      }
      json(res, 200, result);
    } finally {
      await destroyJob(job);
    }
    });
    return;
  }

  json(res, 404, { error: "not found" });
}

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (!err.status) console.error("[sandbox]", err);
    if (!res.headersSent) json(res, err.status || 500, { error: err.status ? err.message : "The sandbox hit an unexpected error." });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`sandbox-runner listening on ${PORT}`);
});
