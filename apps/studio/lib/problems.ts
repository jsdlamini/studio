// Reads what a compiler, interpreter or LaTeX log says went wrong, so the
// editor can mark the line and explain it in plain words.
import { explainError } from "./error-help";
import { memoryProblems } from "./memory-check";

export type Problem = {
  /** File the problem is in, or null when the tool didn't say. */
  path: string | null;
  line: number | null;
  severity: "error" | "warning";
  message: string;
  tip: string;
};

const MAX_PROBLEMS = 30;

const stripTerminalCodes = (text: string) =>
  // eslint-disable-next-line no-control-regex
  text.replace(/\u001b\][^\u0007]*\u0007|\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[=>]/g, "").replace(/\r/g, "");

const cleanPath = (path: string) => path.replace(/^\.\//, "");

function unique(problems: Problem[]): Problem[] {
  const seen = new Set<string>();
  return problems
    .filter((p) => {
      const key = `${p.path}:${p.line}:${p.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_PROBLEMS);
}

/** `report` is what the C++ memory checker wrote, if it found something. */
export function runProblems(output: string, language: "python" | "cpp", report = ""): Problem[] {
  const text = stripTerminalCodes(output);
  if (language === "cpp") {
    const found: Problem[] = [];
    for (const m of text.matchAll(/^([^\s:][^:\n]*\.(?:cpp|cc|cxx|c|h|hpp)):(\d+):\d+: (fatal error|error|warning): (.*)$/gm)) {
      const severity = m[3] === "warning" ? "warning" : "error";
      found.push({
        path: cleanPath(m[1]),
        line: Number(m[2]),
        severity,
        message: m[4].trim(),
        tip: severity === "error" ? explainError(m[0], "cpp").tip : "",
      });
    }
    if (/undefined reference to [`'‘]main/.test(text)) {
      found.push({ path: null, line: null, severity: "error", message: "The program has no main function.", tip: "Every C++ program needs an int main() function." });
    }
    found.push(...memoryProblems(text, report));
    if (/Segmentation fault/.test(text)) {
      found.push({ path: null, line: null, severity: "error", message: "Segmentation fault", tip: "The program touched memory it doesn't own. Check your array positions." });
    }
    return unique(found.sort((a, b) => Number(a.severity === "warning") - Number(b.severity === "warning")));
  }

  // Python stops at the first error, so only the last report matters.
  const last = [...text.matchAll(/^(\w*(?:Error|Exception|Exit|Interrupt|Iteration))(?::[ \t]*(.*))?$/gm)].at(-1);
  if (!last || last[1] === "KeyboardInterrupt") return [];
  const trace = text.slice(0, last.index + last[0].length);
  const start = Math.max(trace.lastIndexOf("Traceback (most recent call last)"), 0);
  const frames = [...trace.slice(start).matchAll(/File "([^"]+)", line (\d+)/g)];
  if (!frames.length) return [];
  // The deepest line the student wrote, not one inside Python's own library.
  const own = frames.filter((f) => !/^<|site-packages|\/lib\/python/.test(f[1])).at(-1) ?? frames.at(-1)!;
  return [
    {
      path: cleanPath(own[1].split("/").length > 1 && own[1].startsWith("/") ? own[1].replace(/^.*?\/(?:sandbox|term|job)-[^/]+\//, "") : own[1]),
      line: Number(own[2]),
      severity: "error",
      message: last[0].trim(),
      tip: explainError(trace.slice(start), "python").tip,
    },
  ];
}

/** The package that common commands come from. */
const PACKAGE_OF: Record<string, string> = {
  "\\toprule": "booktabs", "\\midrule": "booktabs", "\\bottomrule": "booktabs", "\\includegraphics": "graphicx",
  "\\text": "amsmath", "\\eqref": "amsmath", "\\dfrac": "amsmath", "\\mathbb": "amssymb", "\\therefore": "amssymb", "\\because": "amssymb",
  "\\href": "hyperref", "\\url": "hyperref", "\\citep": "natbib", "\\citet": "natbib", "\\multirow": "multirow", "\\textcolor": "xcolor", "\\degree": "gensymb",
};
const ENVIRONMENT_PACKAGE: Record<string, string> = { align: "amsmath", "align*": "amsmath", cases: "amsmath", pmatrix: "amsmath", bmatrix: "amsmath", lstlisting: "listings", tikzpicture: "tikz" };

const LATEX_TIPS: [RegExp, string | ((m: RegExpExecArray, near: string) => string)][] = [
  [/Undefined control sequence/, (_m, near) => PACKAGE_OF[near] ? `${near} needs a package. Add \\usepackage{${PACKAGE_OF[near]}} near the top of your main file.` : `LaTeX doesn't know ${near ? `the command ${near}` : "a command on this line"}. Check the spelling, or load the package it comes from.`],
  [/Environment (\S+) undefined/, (m) => ENVIRONMENT_PACKAGE[m[1]] ? `${m[1]} needs a package. Add \\usepackage{${ENVIRONMENT_PACKAGE[m[1]]}} near the top of your main file.` : `LaTeX doesn't know the environment ${m[1]}. Check the spelling, or load the package it comes from.`],
  [/\\begin\{([^}]+)\} on input line (\d+) ended by \\end\{([^}]+)\}/, (m) => `\\begin{${m[1]}} on line ${m[2]} was never closed. Add \\end{${m[1]}} before \\end{${m[3]}}.`],
  [/\\begin\{([^}]+)\}.*ended by \\end\{([^}]+)\}/, (m) => `\\begin{${m[1]}} was never closed. Add \\end{${m[1]}} before \\end{${m[2]}}.`],
  [/Missing \$ inserted/, "Maths symbols like _ and ^ only work between dollar signs. For a plain underscore, write \\_."],
  [/Extra \}, or forgotten \$/, "There is one } too many, or a missing $."],
  [/Missing [{}] inserted|Runaway argument|File ended while scanning|Paragraph ended before/, "A curly bracket { was opened but never closed near here."],
  [/Misplaced alignment tab character &|Extra alignment tab/, "This row has too many & signs for the table, or an & in ordinary text, which must be written \\&."],
  [/font "([^"]+)" cannot be found/, (m) => `The font ${m[1]} isn't on the server. Upload its .ttf or .otf file to this project, or choose another font.`],
  [/File [`']([^'`]+)' not found/, (m) => `The file ${m[1]} isn't in this project. Check its name, or upload it.`],
  [/Something's wrong--perhaps a missing \\item/, "Every line in a list must start with \\item."],
  [/There's no line here to end/, "Remove the \\\\ here. Leave a blank line to start a new paragraph."],
  [/Double (super|sub)script/, "Use curly brackets to group repeated powers or indexes, like x^{a^b}."],
  [/Missing \\begin\{document\}/, "Text can only come after \\begin{document}."],
  [/Citation [`']([^']+)' .*undefined/, (m) => `No reference has the key ${m[1]}. Add it to your .bib file, or fix the spelling.`],
  [/Reference [`']([^']+)' .*undefined/, (m) => `Nothing is labelled ${m[1]}. Add \\label{${m[1]}}, or fix the spelling.`],
  [/Label [`']([^']+)' multiply defined/, (m) => `The label ${m[1]} is used more than once. Give each one its own name.`],
  [/Unicode character/, "This character isn't supported here. Retype it, or use its LaTeX command."],
  [/Option clash for package/, "This package is loaded twice with different options. Keep only one."],
];

/** Follow-on noise that never helps to find the real mistake. */
const LATEX_NOISE = /^(?:Emergency stop|==> Fatal error|Interruption|I can't write|\s*$)/;

function latexTip(message: string, near: string): string {
  for (const [pattern, tip] of LATEX_TIPS) {
    const m = pattern.exec(message);
    if (m) return typeof tip === "string" ? tip : tip(m, near);
  }
  return "";
}

export function latexProblems(log: string, rootFile = "main.tex"): Problem[] {
  // TeX wraps its log at 79 characters; put wrapped lines back together.
  const lines: string[] = [];
  let joining = false;
  for (const raw of log.replace(/\r/g, "").split("\n")) {
    if (joining) lines[lines.length - 1] += raw;
    else lines.push(raw);
    joining = raw.length === 79;
  }

  const found: Problem[] = [];
  lines.forEach((line, i) => {
    const located = /^((?:\.\/)?[^\s:()]+\.\w+):(\d+): (.*)$/.exec(line);
    const plain = located ? null : /^! (.*)$/.exec(line);
    if (located || plain) {
      const message = (located ? located[3] : plain![1]).trim();
      if (LATEX_NOISE.test(message)) return;
      const context = lines.slice(i + 1, i + 14).find((l) => /^l\.\d+/.test(l)) ?? "";
      const near = /Undefined control sequence/.test(message) ? /(\\[A-Za-z@]+)\s*$/.exec(context)?.[1] ?? "" : "";
      found.push({
        path: located ? cleanPath(located[1]) : cleanPath(rootFile),
        line: located ? Number(located[2]) : Number(/^l\.(\d+)/.exec(context)?.[1]) || null,
        severity: "error",
        message: near ? `Undefined control sequence ${near}` : message.replace(/^LaTeX Error: /, ""),
        tip: latexTip(message, near),
      });
      return;
    }
    const warning = /^(?:LaTeX|Package \w+) Warning: ((?:Citation|Reference|Label) .*)$/.exec(line);
    if (warning) {
      found.push({
        path: cleanPath(rootFile),
        line: Number(/on input line (\d+)/.exec(line)?.[1]) || null,
        severity: "warning",
        message: warning[1].trim(),
        tip: latexTip(warning[1], ""),
      });
    }
  });
  return unique(found.sort((a, b) => Number(a.severity === "warning") - Number(b.severity === "warning")));
}
