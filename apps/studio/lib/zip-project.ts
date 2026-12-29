// Decides what kind of project an imported ZIP is, and which file to open.

type FileEntry = { path: string; kind: string; content: string };

const depth = (path: string) => path.split("/").length;

export function describeImport(entries: FileEntry[]): { mode: "latex" | "python" | "cpp"; mainPath: string } {
  const files = entries.filter((e) => e.kind === "file");
  const pick = (candidates: FileEntry[], favourite: RegExp) =>
    [...candidates].sort(
      (a, b) => Number(favourite.test(b.path)) - Number(favourite.test(a.path)) || depth(a.path) - depth(b.path) || a.path.localeCompare(b.path)
    )[0]?.path;

  // A document with a script beside it is still a document.
  const documents = files.filter((e) => /\.tex$/i.test(e.path) && /^[^%\n]*\\documentclass/m.test(e.content));
  if (documents.length) return { mode: "latex", mainPath: pick(documents, /(^|\/)main\.tex$/i)! };
  const python = files.filter((e) => /\.py$/i.test(e.path));
  if (python.length) return { mode: "python", mainPath: pick(python, /(^|\/)(main|app)\.py$/i)! };
  const cpp = files.filter((e) => /\.(cpp|cc|cxx|c|h|hpp)$/i.test(e.path));
  if (cpp.length) return { mode: "cpp", mainPath: pick(cpp, /(^|\/)main\.(cpp|cc|cxx|c)$/i)! };
  return { mode: "latex", mainPath: pick(files, /\.tex$/i) ?? "" };
}

/** The document to compile: main.tex, or the open file if it is a whole paper, or the likeliest one. */
export function rootDocument(entries: FileEntry[], activePath?: string): string | undefined {
  const whole = (e: FileEntry | undefined) => Boolean(e && /\.tex$/i.test(e.path) && /^[^%\n]*\\documentclass/m.test(e.content));
  if (entries.some((e) => e.kind === "file" && e.path === "main.tex")) return "main.tex";
  const active = entries.find((e) => e.kind === "file" && e.path === activePath);
  if (whole(active)) return activePath;
  const likely = describeImport(entries).mainPath;
  return whole(entries.find((e) => e.path === likely)) ? likely : activePath;
}

/** The folder that holds everything in a ZIP, like "my-paper-main/", or "". */
export function wrapperFolder(paths: string[]): string {
  const top = paths[0]?.includes("/") ? paths[0].slice(0, paths[0].indexOf("/") + 1) : "";
  return top && paths.every((p) => p.startsWith(top)) ? top : "";
}

/** Reads a text file. Older LaTeX files are often not UTF-8. */
export function readImportedText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // The text is kept as UTF-8 from now on, so the paper must say so too.
    return new TextDecoder("windows-1252").decode(bytes).replace(/(\\usepackage\[)(?:latin1|ansinew|cp1252|applemac)(\]\{inputenc\})/, "$1utf8$2");
  }
}
