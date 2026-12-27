import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { StreamLanguage } from "@codemirror/language";
import { cpp } from "@codemirror/legacy-modes/mode/clike";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { applyDraft, readDraft, writeDraft } from "./editor-draft";
import { completionSourceFor, openEnvironments } from "./editor-support";
import { buildLatexTable, ensurePackages, inLatexMath } from "./latex-commands";
import { latexProblems, runProblems } from "./problems";
import { readsInput, runCommandFor } from "./run-command";
import { mergeText } from "./text-merge";
import { describeImport } from "./zip-project";

describe("mergeText", () => {
  const base = "one\ntwo\nthree\nfour\n";
  it("keeps edits made in different places", () => {
    expect(mergeText(base, "ONE\ntwo\nthree\nfour\n", "one\ntwo\nthree\nfour\nfive\n")).toBe("ONE\ntwo\nthree\nfour\nfive\n");
    expect(mergeText(base, "one\nthree\nfour\n", "one\ntwo\nthree\nFOUR\n")).toBe("one\nthree\nFOUR\n");
  });
  it("combines two edits on one line", () => {
    expect(mergeText("The cat sat.\n", "The big cat sat.\n", "The cat sat down.\n")).toBe("The big cat sat down.\n");
  });
  it("keeps my words when both changed the same ones", () => {
    expect(mergeText("a cat\n", "a dog\n", "a cow\n")).toBe("a dog\n");
  });
  it("takes theirs when I changed nothing, and mine when they changed nothing", () => {
    expect(mergeText(base, base, "new")).toBe("new");
    expect(mergeText(base, "new", base)).toBe("new");
  });
  it("never loses a line that only one side added, whatever the mix", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let run = 0; run < 400; run += 1) {
      const start = Array.from({ length: 8 }, (_, i) => `line ${i}`);
      const add = (who: string) => {
        const out = [...start];
        for (let k = 0; k < 3; k += 1) out.splice(rnd(out.length + 1), 0, `${who}${k}`);
        return out.join("\n") + "\n";
      };
      const merged = mergeText(start.join("\n") + "\n", add("a"), add("b"));
      for (const want of [...start, "a0", "a1", "a2", "b0", "b1", "b2"]) expect(merged).toContain(want);
    }
  });
});

describe("drafts", () => {
  const entries = [{ path: "main.py", kind: "file", content: "old" }];
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  it("puts back typing that is newer than the save, and nothing older", () => {
    const s = store();
    writeDraft(s, { user: "u", projectId: "p", savedAt: "2026-01-02T00:00:00Z", files: { "main.py": "new" } });
    expect(applyDraft(entries, "2026-01-01T00:00:00Z", readDraft(s, "u", "p")).entries[0].content).toBe("new");
    expect(applyDraft(entries, "2026-01-03T00:00:00Z", readDraft(s, "u", "p")).entries[0].content).toBe("old");
  });
  it("never shows one person's draft to another", () => {
    const s = store();
    writeDraft(s, { user: "u", projectId: "p", savedAt: "2026-01-02T00:00:00Z", files: { "main.py": "new" } });
    expect(readDraft(s, "someone-else", "p")).toBeNull();
    expect(readDraft(s, "u", "other-project")).toBeNull();
  });
});

describe("runCommandFor", () => {
  const file = (path: string, content: string) => ({ path, kind: "file", content });
  const main = "int main() { return 0; }";
  it("builds only the open program when a project holds several", () => {
    const files = [file("a.cpp", main), file("b.cpp", main), file("util.cpp", "int f() { return 1; }")];
    const command = runCommandFor(files[1], files, "cpp");
    expect(command).toContain("b.cpp util.cpp");
    expect(command).not.toContain("a.cpp");
  });
  it("runs the program a helper file belongs to", () => {
    const files = [file("main.cpp", main), file("util.cpp", "// int main()\nint f();")];
    expect(runCommandFor(files[1], files, "cpp")).toContain("main.cpp util.cpp");
  });
  it("copes with spaces and quotes in names", () => {
    expect(runCommandFor(file("my file.py", ""), [], "python")).toBe("python3 'my file.py'");
    expect(runCommandFor(file("it's; rm.py", ""), [], "python")).toBe(`python3 'it'\\''s; rm.py'`);
  });
  it("spots programs that read input", () => {
    expect(readsInput("n = int(input())", "python")).toBe(true);
    expect(readsInput("std::cout << 1;", "cpp")).toBe(false);
  });
});

describe("runProblems", () => {
  it("reads coloured compiler output", () => {
    const out = "\u001b[01m\u001b[Kmain.cpp:3:17:\u001b[m\u001b[K \u001b[01;31m\u001b[Kerror: \u001b[m\u001b[Kexpected ';' before '}' token\r\n";
    expect(runProblems(out, "cpp")).toEqual([expect.objectContaining({ path: "main.cpp", line: 3, severity: "error", tip: expect.stringContaining("semicolon") })]);
  });
  it("points at the student's own line in a Python report", () => {
    const out = 'Traceback (most recent call last):\n  File "/tmp/x/main.py", line 2, in <module>\n    random.choice([])\n  File "/usr/lib/python3.12/random.py", line 347, in choice\n    raise IndexError\nIndexError: Cannot choose from an empty sequence\n';
    expect(runProblems(out, "python")[0].line).toBe(2);
  });
  it("finds nothing in normal output", () => {
    expect(runProblems("Hello\nError rate: 5\n", "python")).toEqual([]);
  });
});

describe("latexProblems", () => {
  it("names the unknown command and the unclosed environment", () => {
    const log = [
      "./main.tex:4: Undefined control sequence.", "l.4 Text with \\undefinedcmd", "                          here.",
      "./main.tex:7: LaTeX Error: \\begin{itemize} on input line 5 ended by \\end{document}.", "",
      "LaTeX Warning: Reference `fig:x' on page 1 undefined on input line 9.",
      "! Emergency stop.",
    ].join("\n");
    const found = latexProblems(log);
    expect(found.map((p) => p.line)).toEqual([4, 7, 9]);
    expect(found[0].tip).toContain("\\undefinedcmd");
    expect(found[1].tip).toContain("\\end{itemize}");
    expect(found[2]).toMatchObject({ severity: "warning", tip: expect.stringContaining("fig:x") });
  });
  it("says which package a known command needs", () => {
    expect(latexProblems("./main.tex:6: Undefined control sequence.\nl.6     \\toprule\n")[0].tip).toContain("\\usepackage{booktabs}");
  });
  it("joins lines that TeX wrapped at 79 characters", () => {
    const long = `./main.tex:12: LaTeX Error: File \`${"a".repeat(40)}/figure.png' not found.`;
    expect(latexProblems(`${long.slice(0, 79)}\n${long.slice(79)}\n`)[0].tip).toContain("figure.png");
  });
});

describe("LaTeX helpers", () => {
  it("knows when the cursor is in maths", () => {
    const at = (s: string) => inLatexMath(s, s.length);
    expect(at("cost is \\$5 and ")).toBe(false);
    expect(at("so $x + ")).toBe(true);
    expect(at("so $x$ and ")).toBe(false);
    expect(at("$$ a ")).toBe(true);
    expect(at("\\begin{equation}\n a ")).toBe(true);
    expect(at("\\begin{equation}a\\end{equation} b")).toBe(false);
    expect(at("% $ in a comment\ntext ")).toBe(false);
  });
  it("adds a package once, after the others", () => {
    const doc = "\\documentclass{article}\n\\usepackage[margin=1in]{geometry}\n\\begin{document}\n\\end{document}\n";
    const next = ensurePackages(doc, ["booktabs", "booktabs"]);
    expect(next).toContain("{geometry}\n\\usepackage{booktabs}\n\\begin{document}");
    expect(ensurePackages(next, ["booktabs"])).toBe(next);
  });
  it("builds a table and escapes special characters", () => {
    const table = buildLatexTable([["Item", "Cost"], ["Pens & paper", "50%"]], { caption: "Costs_1" });
    expect(table).toContain("Pens \\& paper & 50\\% \\\\");
    expect(table).toContain("\\begin{tabular}{ll}");
    expect(table).toContain("\\label{tab:costs-1}");
  });
  it("escapes backslashes and braces in cells", () => {
    expect(buildLatexTable([["a\\b{c}"]])).toContain("a\\textbackslash{}b\\{c\\}");
  });
  it("tracks open environments", () => {
    expect(openEnvironments("\\begin{document}\\begin{itemize}\\end{itemize}\\begin{table}")).toEqual(["document", "table"]);
  });
});

describe("suggestions", () => {
  const ask = (language: "latex" | "python" | "cpp", doc: string) => {
    const state = EditorState.create({ doc, extensions: language === "cpp" ? [StreamLanguage.define(cpp)] : [] });
    const result = completionSourceFor(language, () => undefined)(new CompletionContext(state, doc.length, false)) as CompletionResult | null;
    return result?.options.map((o) => o.label) ?? [];
  };
  it("offers names already used in the file, and std names", () => {
    const labels = ask("cpp", "int studentCount = 3;\nint main() { stu");
    expect(labels).toContain("studentCount");
    expect(labels).toContain("cout");
  });
  it("offers std:: names once std:: is typed", () => {
    expect(ask("cpp", "std::ve")).toContain("std::vector");
  });
  it("offers methods after a dot, but not after a number", () => {
    expect(ask("python", "names.ap")).toContain("append");
    expect(ask("python", "math.sq")).toContain("sqrt");
    expect(ask("python", "x = 3.")).toEqual([]);
  });
  it("stays quiet while a new name is being made up", () => {
    expect(ask("python", "def pri")).toEqual([]);
  });
  it("closes the innermost LaTeX environment first", () => {
    expect(ask("latex", "\\begin{table}\\begin{tabular}{l}\n\\end{")).toEqual(["tabular", "table"]);
    expect(ask("latex", "\\se")).toContain("\\section");
    expect(ask("latex", "% \\se")).toEqual([]);
  });
});

describe("describeImport", () => {
  const file = (path: string, content = "") => ({ path, kind: "file", content });
  it("opens a paper that has a Python script beside it as LaTeX", () => {
    expect(describeImport([file("scripts/plot.py"), file("chapters/one.tex"), file("main.tex", "\\documentclass{article}")])).toEqual({ mode: "latex", mainPath: "main.tex" });
  });
  it("prefers main.tex, then the file nearest the top", () => {
    const doc = "\\documentclass{article}";
    expect(describeImport([file("a.tex", doc), file("paper/main.tex", doc)]).mainPath).toBe("paper/main.tex");
    expect(describeImport([file("old/a.tex", doc), file("thesis.tex", doc)]).mainPath).toBe("thesis.tex");
  });
  it("recognises Python and C++ projects", () => {
    expect(describeImport([file("util.py"), file("main.py")])).toEqual({ mode: "python", mainPath: "main.py" });
    expect(describeImport([file("src/main.cpp"), file("a.h")])).toEqual({ mode: "cpp", mainPath: "src/main.cpp" });
  });
});
