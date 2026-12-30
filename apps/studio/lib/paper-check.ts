// Reads a LaTeX paper the way an editor's desk does, before it is sent off.
// Nothing here guesses: each finding points at something in the files.
import { bibField, bibRecords, papersToReview } from "@/lib/bib";

type FileEntry = { path: string; kind: string; content: string };
export type Finding = {
  /** "fix" would show in the printed paper. "look" is for the author to judge. */
  level: "fix" | "look";
  text: string;
  path?: string;
  line?: number;
  open?: "comments" | "review";
};
export type PaperCheck = { root: string; findings: Finding[]; passed: string[]; words: number; abstractWords: number };
export type PaperLimits = { words: number; abstractWords: number };

const blank = (text: string) => text.replace(/[^\n]/g, " ");
const stripComments = (tex: string) => tex.replace(/(^|[^\\])(%.*)$/gm, (_, a: string, c: string) => a + blank(c));
/** Comments and code listings go blank, so that line numbers stay right. */
const readable = (tex: string) =>
  stripComments(tex.replace(/(\\begin\{(verbatim|lstlisting|minted|comment)\*?\}[^\n]*)([\s\S]*?)(\\end\{\2\*?\})/g, (_, a: string, _n, body: string, z: string) => a + blank(body) + z));

const clean = (path: string) => {
  const out: string[] = [];
  for (const part of path.trim().replace(/^"|"$/g, "").split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
};
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const lineAt = (text: string, at: number) => text.slice(0, at).split("\n").length;
const some = (names: string[], max = 4) => names.slice(0, max).join(", ") + (names.length > max ? ` and ${names.length - max} more` : "");

const IMAGE = /\.(png|jpe?g|pdf|eps|svg|gif|webp|tiff?|bmp)$/i;
const CITE = /\\(?!citestyle|defcite)[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^{}]*)\}/g;
const REF = /\\(?:(?:eq|auto|page|name|sub|label[cC]|name[cC]|full|[cCvVfF])?ref|[cC]refrange)\*?\{([^{}]*)\}(?:\{([^{}]*)\})?/g;
const INPUT = /\\(?:input|include|subfile)\{([^{}#]+)\}/g;

/** The text of { … } that opens at `open`, with nested braces. */
function braced(text: string, open: number): string | null {
  if (text[open] !== "{") return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}
/** What a command such as \title holds, or null when it is not used. */
function argument(text: string, command: string): string | null {
  const m = new RegExp(`\\\\${command}\\s*(?:\\[[^\\]]*\\]\\s*)?(?=\\{)`).exec(text);
  return m ? braced(text, m.index + m[0].length) : null;
}

const NOT_PROSE = "equation|align|alignat|gather|multline|eqnarray|displaymath|math|flalign|tabular|tabularx|longtable|array|tikzpicture|verbatim|lstlisting|minted|comment|thebibliography|filecontents";
export function countPaperWords(tex: string): number {
  let text = stripComments(tex)
    .replace(new RegExp(`\\\\begin\\{(${NOT_PROSE})(\\*?)\\}[\\s\\S]*?\\\\end\\{\\1\\2\\}`, "g"), " ")
    .replace(/\\verb\*?([^\sa-zA-Z])[\s\S]*?\1/g, " ")
    .replace(/\\\$/g, " ")
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\([\s\S]*?\\\)|(?<!\\)\\\[[\s\S]*?\\\]/g, " x ")
    .replace(/\\href\{[^{}]*\}/g, " ");
  // The title page is not part of the count.
  for (const command of ["title", "author", "date", "affiliation", "thanks"]) {
    const inner = argument(text, command);
    if (inner !== null) text = text.replace(`{${inner}}`, " ");
  }
  return (
    text
      .replace(/\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|input|include|subfile|includegraphics|url|bibliography|bibliographystyle|addbibresource|usepackage|documentclass|graphicspath|vspace|hspace|begin|end|setlength|setcounter|addtocounter|pagestyle|thispagestyle|pagenumbering|fromcode|color|textcolor|rule|newcommand|renewcommand|hypersetup)\*?(?:\s*\[[^\]]*\])*(?:\{[^{}]*\})?/g, " ")
      .replace(/\\['`^"~=.]\s*\{?\\?([a-zA-Z])\}?/g, "$1")
      .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, " ")
      // A formula takes a place in the sentence but is not a word.
      .replace(/ x /g, " ")
      .match(/[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu)?.length ?? 0
  );
}

export function checkPaper(entries: FileEntry[], root: string, limits: PaperLimits, openComments = 0): PaperCheck {
  const files = new Map(entries.filter((e) => e.kind === "file").map((e) => [clean(e.path), e]));
  const findings: Finding[] = [];
  const passed: string[] = [];
  const fix = (text: string, at: Partial<Finding> = {}) => findings.push({ level: "fix", text, ...at });
  const look = (text: string, at: Partial<Finding> = {}) => findings.push({ level: "look", text, ...at });
  /** Runs a check and notes it as passed when it found nothing. */
  const check = (fine: string, run: () => boolean | void) => {
    const before = findings.length;
    if (run() !== false && findings.length === before) passed.push(fine);
  };

  // ── The files that make up the paper, in reading order ──
  const parts: { path: string; text: string }[] = [];
  const seen = new Set<string>();
  const find = (name: string, from: string, endings: string[]) => {
    for (const base of [clean(name), clean(folderOf(root) + name), clean(folderOf(from) + name)])
      for (const end of endings) if (files.has(base + end)) return base + end;
    return null;
  };
  const read = (path: string): string => {
    const file = files.get(path);
    if (!file || seen.has(path)) return "";
    seen.add(path);
    const text = readable(file.content);
    parts.push({ path: file.path, text });
    return text.replace(INPUT, (all, name: string, at: number) => {
      const next = find(name, path, [".tex", ""]);
      if (next) return `\n${read(next)}\n`;
      // Packages such as pgf are read this way too, but only .tex is the author's.
      fix(`The file ${name.trim()} is read into the paper but isn't in the project.`, { path: file.path, line: lineAt(text, at) });
      return all;
    });
  };
  const paper = read(clean(root));
  const start = paper.indexOf("\\begin{document}");
  const stop = paper.lastIndexOf("\\end{document}");
  const front = start === -1 ? "" : paper.slice(0, start);
  const bodyText = paper.slice(start === -1 ? 0 : start + 16, stop > start ? stop : undefined);
  const each = (pattern: RegExp, visit: (m: RegExpMatchArray, at: { path: string; line: number }) => void) => {
    for (const part of parts) for (const m of part.text.matchAll(pattern)) visit(m, { path: part.path, line: lineAt(part.text, m.index!) });
  };

  // ── References ──
  const cited = new Map<string, { path: string; line: number }>();
  let citesAll = false;
  each(CITE, (m, at) => {
    for (const key of m[1].split(",").map((k) => k.trim())) {
      if (key === "*") citesAll = true;
      else if (key && !key.includes("#") && !cited.has(key)) cited.set(key, at);
    }
  });
  const libraries: string[] = [];
  let missingLibrary = false;
  let ownList = false;
  const known = new Set<string>();
  each(/\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{([^{}]+)\}/g, (m, at) => {
    for (const name of m[1].split(",").map((n) => n.trim()).filter(Boolean)) {
      const path = find(name, root, [".bib", ""]);
      if (path) libraries.push(path);
      else { missingLibrary = true; fix(`The reference library ${name.replace(/\.bib$/i, "")}.bib isn't in the project.`, at); }
    }
  });
  each(/\\bibitem(?:\[[^\]]*\])?\{([^{}]+)\}/g, (m) => { ownList = true; known.add(m[1].trim()); });
  const records = [...new Set(libraries)].flatMap((path) => {
    const file = files.get(path)!;
    return bibRecords(file.content).filter((r) => !/^@(?:comment|string|preamble)/i.test(r.text)).map((r) => ({ ...r, path: file.path, line: lineAt(file.content, r.start) }));
  });
  for (const r of records) known.add(r.key);

  check("Every citation is in your reference library", () => {
    if (!cited.size) return false;
    if (!libraries.length && !ownList) {
      if (!missingLibrary) fix("The paper cites sources but has no reference list, so the citations will print as question marks.", [...cited.values()][0]);
      return;
    }
    if (missingLibrary) return;
    for (const [key, at] of cited) if (!known.has(key)) fix(`The citation “${key}” isn't in your reference library.`, at);
  });
  check("You have reviewed every suggested paper you cite", () => {
    if (!cited.size || !records.length) return false;
    const waiting = [...new Set(libraries)].flatMap((path) => papersToReview(files.get(path)!.content)).filter((p) => cited.has(p.key) || citesAll);
    if (waiting.length) fix(waiting.length === 1 ? `You cite a suggested paper that you haven't reviewed yet: ${waiting[0].title}` : `You cite ${waiting.length} suggested papers that you haven't reviewed yet.`, { open: "review" });
  });
  check("Cited references have an author, title and year", () => {
    const used = records.filter((r) => citesAll || cited.has(r.key));
    if (!used.length) return false;
    const firstAt = new Map<string, number>();
    for (const r of records) {
      const same = firstAt.get(r.key.toLowerCase());
      if (same) fix(`Two references share the key “${r.key}”. Only one of them can be used.`, r);
      firstAt.set(r.key.toLowerCase(), r.line);
    }
    for (const r of used) {
      if (/\bcrossref\s*=/i.test(r.text)) continue;
      const has = (...names: string[]) => names.some((n) => bibField(r.text, n));
      const gaps = [has("author", "editor", "organization", "institution", "key") ? "" : "author", has("title", "booktitle") ? "" : "title", has("year", "date") ? "" : "year"].filter(Boolean);
      if (gaps.length) look(`The reference “${r.key}” has no ${gaps.join(" or ")}.`, { path: r.path, line: r.line });
    }
  });
  if (!citesAll) {
    const idle = records.filter((r) => !cited.has(r.key));
    if (idle.length) look(`${idle.length} ${idle.length === 1 ? "reference is" : "references are"} in your library but never cited, so ${idle.length === 1 ? "it" : "they"} won't be printed: ${some(idle.map((r) => r.key))}.`, { path: idle[0].path, line: idle[0].line });
  }

  // ── Labels and the places that point to them ──
  const labels = new Map<string, { path: string; line: number }>();
  const pointed = new Set<string>();
  const wanted: { key: string; at: { path: string; line: number } }[] = [];
  each(/\\label(?:\[[^\]]*\])?\{([^{}#]+)\}|\blabel\s*=\s*\{?([^\s,{}\]#]+)/g, (m, at) => {
    const key = (m[1] ?? m[2]).trim();
    const first = labels.get(key);
    if (first) fix(`The label “${key}” is used twice, so references to it may show the wrong number.`, at);
    else labels.set(key, at);
  });
  each(REF, (m, at) => {
    for (const key of [m[1], ...(m[0].startsWith("\\cref") || m[0].startsWith("\\Cref") ? [m[2] ?? ""] : [])].flatMap((k) => k.split(",")).map((k) => k.trim())) {
      if (!key || key.includes("#")) continue;
      pointed.add(key);
      wanted.push({ key, at });
    }
  });
  check("Every cross-reference points to something", () => {
    if (!wanted.length) return false;
    const told = new Set<string>();
    for (const { key, at } of wanted) {
      if (labels.has(key) || told.has(key)) continue;
      told.add(key);
      fix(`Nothing is labelled “${key}”, so this reference will print as question marks.`, at);
    }
  });

  // ── Figures and tables ──
  const usedImages = new Set<string>();
  const folders = [""];
  each(/\\graphicspath\{((?:\s*\{[^{}]*\})+)\s*\}/g, (m) => { for (const f of m[1].matchAll(/\{([^{}]*)\}/g)) folders.push(clean(f[1]) + (clean(f[1]) ? "/" : "")); });
  let pictures = 0;
  check("Every picture in the paper is in the project", () => {
    each(/\\(?:includegraphics|includesvg|includepdf)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]+)\}/g, (m, at) => {
      const name = m[1].trim();
      if (name.includes("#") || name.includes("\\") || /^example-(?:image|grid)/.test(name)) return;
      pictures++;
      const endings = ["", ".pdf", ".png", ".jpg", ".jpeg", ".eps", ".svg", ".PDF", ".PNG", ".JPG"];
      const path = folders.map((f) => find(f + name, at.path, endings)).find(Boolean);
      if (path) usedImages.add(path);
      else fix(`The picture ${name} isn't in the project.`, at);
    });
    return pictures > 0;
  });
  let floats = 0;
  check("Every figure and table has a caption and is mentioned in the text", () => {
    each(/\\begin\{((?:sideways|wrap)?(figure|table)\*?)\}([\s\S]*?)\\end\{\1\}/g, (m, at) => {
      floats++;
      const caption = argument(m[3], "caption");
      const name = caption?.trim() ? `The ${m[2]} “${caption.replace(/\\[a-zA-Z]+\*?|[{}$]/g, "").replace(/\s+/g, " ").trim().slice(0, 60)}”` : `This ${m[2]}`;
      if (!caption?.trim()) look(`This ${m[2]} has no caption.`, at);
      const own = [...m[3].matchAll(/\\label\{([^{}]+)\}/g)].map((l) => l[1].trim());
      if (!own.some((l) => pointed.has(l))) look(`${name} is never mentioned in the text.`, at);
    });
    return floats > 0;
  });
  const idleImages = [...files.keys()].filter((p) => IMAGE.test(p) && !usedImages.has(p));
  if (idleImages.length) look(`${idleImages.length} ${idleImages.length === 1 ? "picture is" : "pictures are"} in the project but not in the paper: ${some(idleImages)}.`);

  // ── Things left behind ──
  check("No notes to yourself are left in the text", () => {
    each(/\b(?:TODO|FIXME|TBD|XXX)\b|\\todo\b|\?\?|\blorem ipsum\b|\bReplace this (?:abstract|text)\b/gi, (m, at) => {
      if (/^(?:todo|tbd|fixme|xxx)$/i.test(m[0]) && m[0] !== m[0].toUpperCase()) return;
      fix(`“${m[0]}” is still in the text.`, at);
    });
  });
  const title = argument(front, "title") ?? argument(bodyText, "title");
  check("The paper has a title and an author", () => {
    const top = { path: files.get(clean(root))?.path, line: 1 };
    if (!title?.trim()) look("The paper has no title.", top);
    if (!/\\(?:author|IEEEauthor|name)\b/.test(front + bodyText)) look("The paper has no author. That is right only if the journal hides names from reviewers.", top);
  });
  if (openComments) look(`${openComments} ${openComments === 1 ? "comment is" : "comments are"} still open.`, { open: "comments" });

  // ── Length ──
  const abstractAt = /\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/.exec(paper);
  const abstract = abstractAt?.[1] ?? argument(paper, "abstract");
  const abstractWords = abstract ? countPaperWords(abstract) : 0;
  const words = countPaperWords(abstract ? bodyText.replace(abstract, " ") : bodyText);
  const over = (what: string, count: number, limit: number) => fix(`${what} has ${count.toLocaleString("en")} words, ${(count - limit).toLocaleString("en")} over your limit of ${limit.toLocaleString("en")}.`);
  if (limits.words) check(`The paper is within ${limits.words.toLocaleString("en")} words`, () => { if (words > limits.words) over("The paper", words, limits.words); });
  if (abstract === null) look("The paper has no abstract.");
  else if (limits.abstractWords) check(`The abstract is within ${limits.abstractWords.toLocaleString("en")} words`, () => { if (abstractWords > limits.abstractWords) over("The abstract", abstractWords, limits.abstractWords); });

  return { root, findings, passed, words, abstractWords };
}
