// Integration tests for the sandbox runner. Isolation needs root:
//   sudo node --test scripts/sandbox-runner.test.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const PORT = 3987;
const TOKEN = "test-token";
const isRoot = process.getuid?.() === 0;
const has = (bin) => spawnSync("which", [bin]).status === 0;
let runner;

const call = async (path, body, token = TOKEN) => {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sandbox-token": token },
    body: JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const python = (content, stdin = "") =>
  call("/code", { language: "python", files: [{ path: "main.py", content }], mainPath: "main.py", stdin });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s).toString("base64");

before(async () => {
  runner = spawn(process.execPath, [fileURLToPath(new URL("./sandbox-runner.mjs", import.meta.url))], {
    env: { ...process.env, SANDBOX_PORT: String(PORT), SANDBOX_TOKEN: TOKEN, CANARY_SECRET: "canary-1234" },
    stdio: ["ignore", "inherit", "inherit"],
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://127.0.0.1:${PORT}/`); return; } catch { await sleep(100); }
  }
});
after(() => runner?.kill());

test("runs Python with input and returns real errors", async () => {
  assert.equal((await python("print(int(input()) * 2)", "21\n")).output, "42\n");
  const broken = await python("print('hi'\n");
  assert.match(broken.error, /SyntaxError/);
  assert.notEqual(broken.exitCode, 0);
});

test("compiles and runs C++, and reports compile errors", async () => {
  const cpp = (content) => call("/code", { language: "cpp", files: [{ path: "main.cpp", content }], mainPath: "main.cpp" });
  assert.equal((await cpp("#include <iostream>\nint main(){std::cout<<7;}")).output, "7");
  assert.match((await cpp("int main(){ return x; }")).error, /not declared/);
});

test("file handling works inside a program's own folder", async () => {
  const r = await python("open('marks.txt','w').write('71')\nprint(open('marks.txt').read())");
  assert.equal(r.output, "71\n");
});

test("rejects callers without the token", async () => {
  assert.equal((await call("/code", { language: "python", files: [] }, "wrong")).status, 401);
});

test("one student cannot read another's files", { skip: !isRoot }, async () => {
  const term = await call("/term", { files: [{ path: "exam.py", content: "STUDENT-A" }] });
  await sleep(300);
  const r = await python(
    "import glob, os\n" +
    "for d in glob.glob('/tmp/sandbox-*'):\n" +
    "    try:\n        for f in os.listdir(d): print(open(os.path.join(d, f)).read())\n" +
    "    except PermissionError: print('denied')"
  );
  assert.doesNotMatch(r.output, /STUDENT-A/);
  assert.match(r.output, /denied/);
  await call("/term/kill", { sessionId: term.sessionId });
});

test("a program cannot read the runner's environment or kill it", { skip: !isRoot }, async () => {
  const r = await python(
    "import os, signal\nfor p in filter(str.isdigit, os.listdir('/proc')):\n" +
    "    try:\n        d = open(f'/proc/{p}/environ').read()\n        if 'canary' in d: print('LEAK')\n    except OSError: pass\n" +
    `try:\n    os.kill(${runner.pid}, signal.SIGKILL); print('KILLED')\nexcept PermissionError: print('safe')`
  );
  assert.equal(r.output, "safe\n");
});

test("background processes die with the run", { skip: !isRoot }, async () => {
  const r = await python("import os, time\npid = os.fork()\nif pid == 0:\n    os.setsid()\n    os.closerange(0, 3)\n    time.sleep(60)\nelse:\n    print(pid)");
  await sleep(300);
  // Gone, or a zombie waiting for the container's init to reap it.
  let state = "gone";
  try { state = /^State:\s+(\w)/m.exec(readFileSync(`/proc/${r.output.trim()}/status`, "utf8"))[1]; } catch { /* gone */ }
  assert.ok(state === "gone" || state === "Z", state);
});

test("a fork bomb does not take the service down", { skip: !isRoot }, async () => {
  await python("import os\nwhile True:\n    try: os.fork()\n    except OSError: break");
  assert.equal((await python("print('alive')")).output, "alive\n");
});

test("terminal file sync cannot be tricked into writing elsewhere", { skip: !isRoot }, async () => {
  const { sessionId } = await call("/term", { files: [] });
  await call("/term/stdin", { sessionId, data: "ln -s /etc/sandbox-escape link.txt\n" });
  await sleep(500);
  await call("/term/files", { sessionId, files: [{ path: "link.txt", content: "x" }, { path: "ok.txt", content: "synced" }] });
  await call("/term/stdin", { sessionId, data: "cat ok.txt; ls /etc/sandbox-escape\n" });
  await sleep(500);
  const { stdout } = await call("/term/poll", { sessionId });
  assert.match(stdout, /synced/);
  assert.match(stdout, /No such file/);
  await call("/term/kill", { sessionId });
});

test("a whole class can press Run together", async () => {
  const results = await Promise.all(Array.from({ length: 50 }, (_, i) => python(`print(${i})`)));
  results.forEach((r, i) => assert.equal(r.output, `${i}\n`));
});

test("unit-test grading passes good code and fails bad code", { skip: spawnSync("python3", ["-m", "pytest", "--version"]).status !== 0 }, async () => {
  const grade = (content) => call("/test", {
    mode: "pytest",
    files: [{ path: "solution.py", content }, { path: "test_solution.py", content: "def test_ok(): pass" }],
    testFilePath: "test_solution.py",
    testFileContent: "from solution import add\ndef test_add():\n    assert add(2, 3) == 5\n",
  });
  assert.equal((await grade("def add(a, b): return a + b")).exitCode, 0);
  assert.notEqual((await grade("def add(a, b): return a - b")).exitCode, 0);
});

test("draws figures", { skip: spawnSync("python3", ["-c", "import matplotlib"]).status !== 0 }, async () => {
  const { png } = await call("/figure", { code: "import matplotlib.pyplot as plt\nplt.plot([1,2])\nplt.savefig('figure_0.png')" });
  assert.equal(Buffer.from(png, "base64").subarray(1, 4).toString(), "PNG");
});

test("compiles LaTeX, reuses builds and keeps projects apart", { skip: !has("latexmk") }, async () => {
  const doc = (body) => `\\documentclass{article}\\begin{document}${body}\\end{document}`;
  const compile = (key, body, extra = {}) =>
    call("/latex", { engine: "latexmk", rootFile: "main.tex", buildKey: key.repeat(64), files: [{ path: "main.tex", b64: b64(doc(body)) }], ...extra });
  const first = await compile("a", "Hello", { fresh: true });
  assert.equal(Buffer.from(first.pdf, "base64").subarray(0, 4).toString(), "%PDF");
  assert.ok(first.synctex);
  assert.ok((await compile("a", "Hello again")).pdf);
  const bad = await compile("b", "\\undefinedthing", { fresh: true });
  assert.equal(bad.failed, true);
  assert.match(Buffer.from(bad.log, "base64").toString(), /Undefined control sequence/);
  if (isRoot) {
    const snoop = await compile("c", `\\input{/tmp/sandbox-latex/${"a".repeat(64)}/main.tex}`, { fresh: true });
    assert.equal(snoop.failed, true);
  }
});
