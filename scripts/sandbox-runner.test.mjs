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
  const { output } = await call("/term/poll", { sessionId });
  assert.match(output, /synced/);
  assert.match(output, /No such file/);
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
  const { png } = await call("/figure", { code: "import matplotlib.pyplot as plt\nplt.plot([1,2])" });
  assert.equal(Buffer.from(png, "base64").subarray(1, 4).toString(), "PNG");
  // The project's own data and modules are there, and errors name the real line.
  const files = [{ path: "data.csv", content: "1\n2\n" }, { path: "src/helper.py", content: "def load():\n    return [int(x) for x in open('data.csv')]\n" }];
  const drawn = await call("/figure", { files, mainPath: "src/plot.py", code: "from helper import load\nplt.plot(load())" });
  assert.equal(drawn.error, undefined);
  assert.match((await call("/figure", { files, mainPath: "src/plot.py", code: "x = 1\nprint(nope)" })).error, /src\/plot\.py", line 2/);
  assert.match((await call("/figure", { code: "print(1)" })).error, /did not draw a figure/);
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

const terminal = async (files = []) => {
  const { sessionId } = await call("/term", { files });
  let since = 0;
  const read = async () => {
    const r = await call("/term/poll", { sessionId, since });
    since = r.next;
    return r;
  };
  // Types a command and reads until it prints the marker.
  const run = async (command) => {
    await call("/term/stdin", { sessionId, data: `${command}; echo do''ne\n` });
    let output = "", skipped = 0;
    for (let i = 0; i < 100 && !/^done\r?$/m.test(output); i++) {
      await sleep(50);
      const r = await read();
      output += r.output;
      skipped += r.skipped;
    }
    return { output, skipped };
  };
  return { sessionId, run, changes: () => call("/term/changes", { sessionId }), kill: () => call("/term/kill", { sessionId }) };
};

test("the terminal still answers after a program prints a lot", async () => {
  const t = await terminal([{ path: "big.py", content: "for i in range(60000): print('line', i)\n" }]);
  const big = await t.run("python3 big.py");
  assert.match(big.output, /line 59999/);
  assert.match((await t.run("echo HELLO")).output, /^HELLO/m);
  await t.kill();
});

test("files a program saves come back once", async () => {
  const t = await terminal([
    { path: "main.py", content: "open('out.csv','w').write('a,b')\nopen('notes.txt','a').write('!')\nimport os\nos.makedirs('plots',exist_ok=True)\nopen('plots/p.png','wb').write(b'\\x89PNG\\x00')\n" },
    { path: "notes.txt", content: "hi" },
    { path: "dot.png", content: b64("\x00\x01pic"), encoding: "base64" },
  ]);
  assert.deepEqual((await t.changes()).files, []);
  await t.run("python3 main.py; ln -s /etc/passwd link.txt; wc -c dot.png");
  const { files } = await t.changes();
  assert.deepEqual(files.map((f) => f.path).sort(), ["notes.txt", "out.csv", "plots/p.png"]);
  assert.equal(Buffer.from(files.find((f) => f.path === "notes.txt").b64, "base64").toString(), "hi!");
  assert.deepEqual((await t.changes()).files, []);
  await t.kill();
});

test("exports a paper to Word and Markdown", { skip: !has("pandoc") }, async () => {
  const paper = String.raw`\documentclass{article}\begin{document}\section{Rain}\input{body}\bibliography{refs}\end{document}`;
  const files = [
    { path: "main.tex", content: paper },
    { path: "body.tex", content: String.raw`Rain fell \cite{dube}, so $x^2$. \includegraphics{gone.png}` },
    { path: "refs.bib", content: "@article{dube, author={Dube, T.}, title={Rainfall}, journal={J}, year={2020}}" },
  ];
  const md = await call("/export", { files, rootFile: "main.tex", format: "md" });
  const text = Buffer.from(md.file, "base64").toString();
  assert.match(text, /# Rain/);
  assert.match(text, /\$x\^2\$/);
  assert.match(text, /Dube/);
  const docx = await call("/export", { files, rootFile: "main.tex", format: "docx" });
  assert.equal(Buffer.from(docx.file, "base64").subarray(0, 2).toString(), "PK");
  assert.deepEqual(docx.missing, ["gone.png"]);
  const badBib = await call("/export", { files: [...files.slice(0, 2), { path: "refs.bib", content: "@article{dube, author={" }], rootFile: "main.tex", format: "md" });
  assert.match(Buffer.from(badBib.file, "base64").toString(), /# Rain/);
  assert.equal(badBib.references, false);
  assert.equal((await call("/export", { files, rootFile: "main.tex", format: "constructor" })).status, 400);
});

test("reads a paper's results from Python", { skip: !has("python3") }, async () => {
  const main = [
    "import os, sys",
    "from dataclasses import dataclass",
    "rows = [line.split(',') for line in open('data/marks.csv').read().split()]",
    "count = len(rows)",
    "mean = sum(float(r[1]) for r in rows) / count",
    "p_value = 0.0000123",
    "place = 'Maun & R_1'",
    "table = {'Name': [r[0] for r in rows], 'Mark': [float(r[1]) for r in rows]}",
    "open('tables/out.csv', 'w').write('done')",
    "if __name__ == '__main__': sys.exit(0)",
  ].join("\n");
  const want = (variable, digits = "", table = false) => ({ key: variable, variable, digits, table });
  const r = await call("/results", {
    files: [{ path: "code/main.py", content: main }, { path: "data/marks.csv", content: "Neo,61\nThabo,70.5\n" }],
    folders: ["tables"],
    scripts: [{ path: "code/main.py", figures: [], values: [want("count"), want("mean"), want("mean", "1"), want("p_value"), want("place"), want("table", "1", true), want("rows"), want("gone")] }],
  });
  assert.deepEqual(r.values.map((v) => v.text), [
    "2", "65.75", "65.8", "\\ensuremath{1.23\\times 10^{-5}}", "Maun \\& R\\_1",
    "\\begin{tabular}{lr}\\hline Name & Mark \\\\ \\hline Neo & 61.0 \\\\ Thabo & 70.5 \\\\ \\hline\\end{tabular}",
  ]);
  assert.deepEqual(r.failed.map((f) => f.error), [
    "rows holds many values, and the paper needs one.",
    "gone was not set when the program finished. Set it outside any function.",
  ]);
  assert.deepEqual(r.files.map((f) => f.path), ["tables/out.csv"]);
});

test("a failing result file names the line, and the next file still runs", async () => {
  const value = [{ key: "x", variable: "x", digits: "", table: false }];
  const r = await call("/results", {
    files: [{ path: "a.py", content: "y = 1\nx = 1 / 0\n" }, { path: "b.py", content: "x = 5\n" }],
    scripts: [{ path: "a.py", values: value }, { path: "b.py", values: value }],
  });
  assert.match(r.failed[0].error, /File "a.py", line 2/);
  assert.equal(r.values[0].text, "5");
});

test("draws the figures and data tables a paper asks for", { skip: spawnSync("python3", ["-c", "import matplotlib, pandas"]).status !== 0 }, async () => {
  const r = await call("/results", {
    files: [{ path: "plot.py", content: "import matplotlib.pyplot as plt, pandas as pd\nplt.plot([1, 2])\nplt.figure(); plt.bar([1], [2])\nplt.show()\ndf = pd.DataFrame({'site': ['A', 'A', 'B'], 'rain': [1.5, 2.5, None]}).groupby('site').mean()\n" }],
    scripts: [{ path: "plot.py", figures: [{ path: "figures/plot-2.png", index: 1 }, { path: "figures/plot-3.png", index: 2 }], values: [{ key: "df", variable: "df", digits: "", table: true }] }],
  });
  assert.deepEqual(r.files.map((f) => f.path), ["figures/plot-2.png"]);
  assert.match(r.failed[0].error, /did not draw the figure figures\/plot-3.png/);
  assert.equal(r.values[0].text, "\\begin{tabular}{lr}\\hline site & rain \\\\ \\hline A & 2 \\\\ B & -- \\\\ \\hline\\end{tabular}");
});

test("the memory checker's report reaches the editor, not the terminal", { skip: !has("g++") }, async () => {
  const content = "#include <iostream>\nint main() {\n  int* p = new int(5);\n  delete p;\n  std::cout << *p;\n}\n";
  const term = await call("/term", { files: [{ path: "main.cpp", content }] });
  await sleep(400);
  await call("/term/stdin", { sessionId: term.sessionId, data: "g++ -g -fsanitize=address,undefined -o program main.cpp && ./program; echo ended\r" });
  let output = "";
  for (let i = 0; i < 60 && !/\rended/.test(output); i++) {
    await sleep(250);
    output = (await call("/term/poll", { sessionId: term.sessionId, since: 0 })).output;
  }
  assert.doesNotMatch(output, /AddressSanitizer/);
  const changed = await call("/term/changes", { sessionId: term.sessionId });
  assert.match(changed.report, /heap-use-after-free[\s\S]*main\.cpp:5/);
  assert.deepEqual(changed.files, []);
  assert.equal((await call("/term/changes", { sessionId: term.sessionId })).report, "");
  await call("/term/kill", { sessionId: term.sessionId });
});

test("compiles with the fonts in the project", { skip: !has("xelatex") || !has("latexmk") || spawnSync("fc-list", [":family=Liberation Sans"]).stdout?.length < 5 }, async () => {
  const font = spawnSync("fc-match", ["-f", "%{file}", "Liberation Sans"]).stdout.toString();
  const tex = "\\documentclass{article}\\usepackage{fontspec}\\setmainfont{body}[Path=fonts/,Extension=.ttf]\\begin{document}Dumelang, \u0161\\end{document}";
  for (const program of ["xelatex", "lualatex"].filter(has)) {
    const r = await call("/latex", {
      engine: "latexmk", program, rootFile: "main.tex",
      files: [{ path: "main.tex", b64: b64(tex) }, { path: ".latexmkrc", b64: b64("$out_dir = 'build';") }, { path: "fonts/body.ttf", b64: readFileSync(font).toString("base64") }],
    });
    assert.equal(r.failed, false, Buffer.from(r.log ?? "", "base64").toString().slice(-1500));
    assert.equal(Buffer.from(r.pdf, "base64").subarray(0, 5).toString(), "%PDF-");
  }
});
