// Decides what kind of project an imported ZIP is, and which file to open.

type FileEntry = { path: string; kind: string; content: string };

const depth = (path: string) => path.split("/").length;

export function describeImport(entries: FileEntry[]): { mode: "latex" | "python" | "cpp"; mainPath: string } {
  const files = entries.filter((e) => e.kind === "file");
  const pick = (candidates: FileEntry[], favourite: RegExp) =>
    [...candidates].sort(
      (a, b) => Number(favourite.test(b.path)) - Number(favourite.test(a.path)) || depth(a.path) - depth(b.path) || a.path.localeCompare(b.path)
    )[0]?.path;

  // A document with a script beside it is still a document, as on Overleaf.
  const documents = files.filter((e) => /\.tex$/i.test(e.path) && /^[^%\n]*\\documentclass/m.test(e.content));
  if (documents.length) return { mode: "latex", mainPath: pick(documents, /(^|\/)main\.tex$/i)! };
  const python = files.filter((e) => /\.py$/i.test(e.path));
  if (python.length) return { mode: "python", mainPath: pick(python, /(^|\/)(main|app)\.py$/i)! };
  const cpp = files.filter((e) => /\.(cpp|cc|cxx|c|h|hpp)$/i.test(e.path));
  if (cpp.length) return { mode: "cpp", mainPath: pick(cpp, /(^|\/)main\.(cpp|cc|cxx|c)$/i)! };
  return { mode: "latex", mainPath: pick(files, /\.tex$/i) ?? "" };
}
