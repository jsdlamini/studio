// Works out what to type into the terminal to run the open file.

type FileEntry = { path: string; kind: string; content: string };

const quote = (path: string) => (/^[\w./-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`);
const hasMain = (code: string) =>
  /\bint\s+main\s*\(/.test(code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""));

export function runCommandFor(active: FileEntry, entries: FileEntry[], language: "python" | "cpp", checkMemory = true): string {
  if (language === "python") return `python3 ${quote(active.path)}`;
  const sources = entries.filter((e) => e.kind === "file" && /\.(cpp|cc|cxx|c)$/i.test(e.path));
  const own = sources.filter((e) => e.path === active.path);
  const helpers = sources.filter((e) => e.path !== active.path && !hasMain(e.content));
  const programs = sources.filter((e) => e.path !== active.path && hasMain(e.content));
  // Several practice programs can share a project: build the open one, not all
  // of them. From a helper file, build the program it belongs to.
  const chosen = hasMain(active.content) || !programs.length ? [...own, ...helpers] : [programs[0], ...own, ...helpers];
  const list = chosen.length ? chosen.map((e) => quote(e.path)) : [quote(active.path)];
  // The checks stop the program at the line where it misuses memory, instead of
  // letting it print a wrong answer. They make it about twice as slow or more.
  const flags = checkMemory ? "-g -O1 -Wall -fsanitize=address,undefined -D_GLIBCXX_ASSERTIONS" : "-O2 -Wall";
  return `g++ -std=c++17 ${flags} -o program ${list.join(" ")} && ./program`;
}

/** Programs that read input need the keyboard as soon as they start. */
export const readsInput = (code: string, language: "python" | "cpp") =>
  language === "python" ? /\binput\s*\(|sys\.stdin/.test(code) : /\bcin\b|\bgetline\s*\(|\bscanf\s*\(|\bgetchar\s*\(/.test(code);
