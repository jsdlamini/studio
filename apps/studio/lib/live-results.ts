// Live results: a paper takes its numbers, tables and figures straight from
// the project's Python files. \fromcode{mean_yield} prints the variable
// mean_yield, \tablefromcode{summary} prints a table, and a figure the code
// saves is refreshed. The values live in one small LaTeX file, so the paper
// also compiles anywhere else.
import { isBinaryAssetPath } from "./project-assets";
import type { Problem } from "./problems";

type Entry = { path: string; kind: "file" | "folder"; content: string };
type Use = { table: boolean; digits: string; name: string; path: string; line: number };
export type LiveScript = {
  path: string;
  /** What the paper asks of this file. `key` is what is written in the paper. */
  values: { key: string; variable: string; digits: string; table: boolean }[];
  /** Pictures to save from the figures it draws, by position. */
  figures: { path: string; index: number }[];
};
export type LivePlan = {
  scripts: LiveScript[];
  /** Folders the code may save into, which must be there before it runs. */
  folders: string[];
  /** Changes when the code or its data changes. */
  inputs: string;
  /** The inputs of the last run that worked, or null when there was none. */
  recorded: string | null;
  /** The paper asks for something that has never been worked out. */
  incomplete: boolean;
  problems: Problem[];
};
export type LiveAnswer = {
  values?: { key: string; digits: string; table: boolean; text: string }[];
  failed?: { path: string; key?: string; error: string }[];
};

export const RESULTS_FILE = "results-from-code.tex";
const INPUT_LINE = `\\input{${RESULTS_FILE.replace(/\.tex$/, "")}}`;

const isTex = (e: Entry) => e.kind === "file" && /\.tex$/i.test(e.path) && e.path !== RESULTS_FILE;
const isPython = (e: Entry) => e.kind === "file" && /\.py$/i.test(e.path);
const withoutComments = (text: string) => text.replace(/(^|[^\\])%.*$/gm, "$1");
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const baseName = (path: string) => path.split("/").pop()!;
const stem = (path: string) => baseName(path).replace(/\.py$/i, "");

/** Where the first figure a Python file draws is kept. */
export const figurePathFor = (script: string) => `figures/${stem(script).replace(/[^\w-]+/g, "-")}.png`;

/** A short fingerprint. It only has to notice a change, not resist an attack. */
function fingerprint(parts: string[]): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const part of [...parts, String(parts.length)]) {
    for (let i = 0; i < part.length; i++) {
      const c = part.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ 0x1f, 2654435761) ^ (b >>> 13);
    b = Math.imul(b ^ 0x1f, 1597334677) ^ (a >>> 16);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

function findUses(tex: Entry[]): Use[] {
  return tex.flatMap((e) =>
    withoutComments(e.content).split("\n").flatMap((text, i) =>
      [...text.matchAll(/\\(table)?fromcode(?:\[(\d*)\])?\{([^{}\n]+)\}/g)]
        .filter((m) => !m[3].includes("#"))
        .map((m) => ({ table: Boolean(m[1]), digits: m[2] ?? "", name: m[3].trim(), path: e.path, line: i + 1 }))
    )
  );
}

/** Names a Python file sets outside any function, in order. */
export function topLevelNames(code: string): string[] {
  const names = new Set<string>();
  for (const m of code.replace(/("""|''')[\s\S]*?\1/g, (s) => s.replace(/[^\n]/g, " ")).matchAll(/^([A-Za-z_]\w*(?:[ \t]*,[ \t]*[A-Za-z_]\w*)*)[ \t]*(?::[^=\n]+)?=(?!=)/gm)) {
    for (const name of m[1].split(",")) names.add(name.trim());
  }
  return [...names].filter((n) => !n.startsWith("_"));
}

const setsName = (code: string, name: string) =>
  topLevelNames(code).includes(name) ||
  // Set inside a top-level `if`, `for` or `with`.
  new RegExp(`^[ \\t]+${escapeRegExp(name)}[ \\t]*=(?!=)`, "m").test(code);

type ResultsRecord = { inputs: string | null; saved: string[]; values: Map<string, string> };
const valueKey = (v: { table: boolean; digits: string; key: string }) => `${v.table ? "table" : ""}fromcode:${v.digits}:${v.key}`;

export function readResults(entries: readonly Entry[]): ResultsRecord {
  const text = entries.find((e) => e.path === RESULTS_FILE)?.content ?? "";
  return {
    inputs: /^% inputs: (\w+)$/m.exec(text)?.[1] ?? null,
    saved: [...text.matchAll(/^% saved: (.+)$/gm)].map((m) => m[1]),
    values: new Map(
      [...text.matchAll(/^\\expandafter\\def\\csname ((?:table)?fromcode:\d*:)\\detokenize\{([^}]*)\}\\endcsname\{(.*)\}$/gm)].map((m) => [m[1] + m[2], m[3]])
    ),
  };
}

/** What the paper needs from the code, or null when it uses none. */
export function planLiveResults(entries: Entry[]): LivePlan | null {
  const tex = entries.filter(isTex);
  const python = entries.filter(isPython).sort((a, b) => a.path.localeCompare(b.path));
  const uses = findUses(tex);
  const paper = tex.map((e) => withoutComments(e.content)).join("\n");
  const definesOwn = /\\(?:re)?newcommand\*?\{?\\fromcode\b/.test(paper);
  if (definesOwn || (!uses.length && !python.length)) return null;

  const problems: Problem[] = [];
  const scripts = new Map<string, LiveScript>();
  const need = (path: string) => {
    if (!scripts.has(path)) scripts.set(path, { path, values: [], figures: [] });
    return scripts.get(path)!;
  };

  for (const use of uses) {
    const slash = use.name.lastIndexOf("/");
    const variable = use.name.slice(slash + 1);
    const file = use.name.slice(0, Math.max(slash, 0)).replace(/\.py$/i, "");
    const sources = file
      ? python.filter((e) => e.path.replace(/\.py$/i, "") === file || stem(e.path) === file)
      : python.filter((e) => setsName(e.content, variable));
    const complain = (message: string, tip: string) => problems.push({ path: use.path, line: use.line, severity: "warning", message, tip });
    if (!sources.length) {
      complain(
        file ? `There is no Python file called ${file}.py.` : `No Python file here sets ${variable}.`,
        file ? "Check the name before the slash." : `Add a line such as ${variable} = ... to a Python file in this project, outside any function.`
      );
      continue;
    }
    if (sources.length > 1) {
      complain(`${variable} is set in ${sources.map((e) => baseName(e.path)).join(" and ")}.`, `Say which one you mean, like \\fromcode{${stem(sources[0].path)}/${variable}}.`);
      continue;
    }
    const wanted = { key: use.name, variable, digits: use.digits, table: use.table };
    const script = need(sources[0].path);
    if (!script.values.some((v) => valueKey(v) === valueKey(wanted))) script.values.push(wanted);
  }

  const files = new Map(entries.filter((e) => e.kind === "file").map((e) => [e.path, e]));
  let missingFigure = false;
  const folders = new Set(entries.filter((e) => e.kind === "folder").map((e) => e.path.replace(/\/+$/, "")));
  for (const m of paper.matchAll(/\\includegraphics\*?(?:\[[^\]]*\])?\{([^{}\n]+)\}/g)) {
    const path = m[1].trim().replace(/^\.\//, "");
    const name = baseName(path);
    for (const e of python) {
      const own = figurePathFor(e.path).replace(/\.png$/, "");
      const drawn = new RegExp(`^${escapeRegExp(own)}(?:-(\\d+))?(?:\\.png)?$`).exec(path);
      const saves = /savefig|\.save\(|imwrite|write_image/.test(e.content) && new RegExp(`["'/]${escapeRegExp(name)}(?:\\.\\w+)?["']`).test(e.content);
      if (!drawn && !saves) continue;
      const script = need(e.path);
      if (path.includes("/")) folders.add(path.slice(0, path.lastIndexOf("/")));
      if (drawn && !saves) script.figures.push({ path: /\.png$/.test(path) ? path : `${path}.png`, index: Number(drawn[1] ?? 1) - 1 });
      if (![...files.keys()].some((f) => (f === path || f.replace(/\.\w+$/, "") === path) && files.get(f)!.content)) missingFigure = true;
    }
  }
  if (!scripts.size) return uses.length ? { scripts: [], folders: [], inputs: "", recorded: null, incomplete: false, problems } : null;

  const record = readResults(entries);
  const list = [...scripts.values()].sort((a, b) => a.path.localeCompare(b.path));
  const code = python.map((e) => e.content).join("\n");
  const inputs = fingerprint(
    entries
      .filter((e) => e.kind === "file" && !record.saved.includes(e.path) && !/\.(tex|bib|sty|cls|bst|md)$/i.test(e.path))
      .filter((e) => !isBinaryAssetPath(e.path) || (code.includes(baseName(e.path)) && !list.some((s) => s.figures.some((f) => f.path === e.path))))
      .sort((a, b) => (a.path < b.path ? -1 : 1))
      .flatMap((e) => [e.path, e.content])
  );
  const incomplete = missingFigure || list.some((s) => s.values.some((v) => !record.values.has(valueKey(v))));
  return { scripts: list, folders: [...folders].filter(Boolean), inputs, recorded: record.inputs, incomplete, problems };
}

function resultsFile(inputs: string, saved: string[], values: Map<string, string>): string {
  const define = (name: string) =>
    `\\providecommand{\\${name}}[2][]{\\ifcsname ${name}:#1:\\detokenize{#2}\\endcsname\\csname ${name}:#1:\\detokenize{#2}\\endcsname\\else\\textbf{??}\\fi}`;
  return [
    "% Results from the Python files in this project.",
    "% Studio writes this file again when the code changes, so don't edit it.",
    `% inputs: ${inputs}`,
    ...saved.map((path) => `% saved: ${path}`),
    define("fromcode"),
    define("tablefromcode"),
    ...[...values].map(([key, text]) => {
      const cut = key.lastIndexOf(":") + 1;
      return `\\expandafter\\def\\csname ${key.slice(0, cut)}\\detokenize{${key.slice(cut)}}\\endcsname{${text}}`;
    }),
    "",
  ].join("\n");
}

/** Loads the results in the paper, once, just before the text begins. */
export function withResultsLine(tex: string): string {
  if (withoutComments(tex).includes(INPUT_LINE)) return tex;
  const at = /^[ \t]*\\begin\{document\}/m.exec(tex);
  return at ? `${tex.slice(0, at.index)}${INPUT_LINE}\n${tex.slice(at.index)}` : tex;
}

/**
 * The project with new results in it. `after` already holds the files the code
 * saved. A value that could not be worked out keeps its earlier one.
 */
export function applyResults<T extends Entry>(
  after: (T | Entry)[],
  rootPath: string,
  plan: LivePlan,
  answer: LiveAnswer,
  saved: string[]
): (T | Entry)[] {
  const before = readResults(after);
  const allSaved = [...new Set([...before.saved, ...saved])];
  const values = new Map<string, string>();
  for (const v of plan.scripts.flatMap((s) => s.values)) {
    const key = valueKey(v);
    const fresh = answer.values?.find((a) => valueKey(a) === key)?.text ?? before.values.get(key);
    if (fresh !== undefined) values.set(key, fresh);
  }
  const usesValues = plan.scripts.some((s) => s.values.length);
  // The saved files are outputs, so they must not count as a change next time.
  const probe = after.filter((e) => e.path !== RESULTS_FILE);
  const marker: Entry = { path: RESULTS_FILE, kind: "file", content: resultsFile("0", allSaved, values) };
  const inputs = answer.failed?.length ? before.inputs ?? "0" : planLiveResults([...probe, marker])?.inputs ?? plan.inputs;
  const content = resultsFile(inputs, allSaved, values);
  const next = after.map((e) => {
    if (e.path === RESULTS_FILE) return e.content === content ? e : { ...e, content };
    if (e.path !== rootPath || !usesValues) return e;
    const tex = withResultsLine(e.content);
    return tex === e.content ? e : { ...e, content: tex };
  });
  if (!next.some((e) => e.path === RESULTS_FILE)) next.push({ path: RESULTS_FILE, kind: "file", content });
  return next;
}

/** For exports: writes the values into the text, where macros are not read. */
export function writeResultsInto<T extends Entry>(entries: T[]): T[] {
  const { values } = readResults(entries);
  if (!values.size) return entries;
  return entries.map((e) =>
    !isTex(e) ? e : {
      ...e,
      content: e.content.replace(/\\(table)?fromcode(?:\[(\d*)\])?\{([^{}\n]+)\}/g, (whole, table, digits, name) =>
        values.get(valueKey({ table: Boolean(table), digits: digits ?? "", key: name.trim() })) ?? whole),
    }
  );
}

/** What to offer after \fromcode{, with the last value of each. */
export function resultNames(entries: Entry[]): { name: string; detail: string }[] {
  const { values } = readResults(entries);
  const python = entries.filter(isPython).map((e) => ({ path: e.path, names: topLevelNames(e.content) }));
  return python.flatMap(({ path, names }) =>
    names.map((variable) => {
      const shared = python.filter((p) => p.names.includes(variable)).length > 1;
      const name = shared ? `${stem(path)}/${variable}` : variable;
      const last = values.get(`fromcode::${name}`);
      return { name, detail: [last && last.length < 24 ? last : "", baseName(path)].filter(Boolean).join("  ") };
    })
  );
}
