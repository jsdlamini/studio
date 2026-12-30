import { describe, expect, it } from "vitest";
import { checkPaper, countPaperWords } from "./paper-check";
import { markForReview } from "./bib";
import { RESEARCH_TEMPLATES } from "./research-templates";

const f = (path: string, content = "") => ({ path, kind: "file", content });
const none = { words: 0, abstractWords: 0 };
const wrap = (body: string, end = "\\bibliography{refs}") => `\\documentclass{article}\n\\title{Rain}\n\\author{T}\n\\begin{document}\n\\begin{abstract}\nShort words here.\n\\end{abstract}\n${body}\n${end}\n\\end{document}\n`;
const bib = "@article{nkosi, author={T. Nkosi}, title={Rain}, year={2020}}\n@book{old, author={A}, title={B}, year=1999}\n";
const texts = (files: ReturnType<typeof f>[], limits = none, open = 0) => checkPaper(files, "main.tex", limits, open).findings.map((x) => `${x.level}: ${x.text}`);

describe("the check before submitting", () => {
  it("finds nothing to fix in a finished paper", () => {
    const tex = wrap("Rain \\cite{nkosi,old} fell, see Figure~\\ref{fig:a}.\n\\begin{figure}\\includegraphics[width=3cm]{figures/a}\\caption{Rain}\\label{fig:a}\\end{figure}");
    const result = checkPaper([f("main.tex", tex), f("refs.bib", bib), f("figures/a.png")], "main.tex", { words: 100, abstractWords: 100 });
    expect(result.findings).toEqual([]);
    expect(result.passed).toHaveLength(10);
  });

  it("finds missing and unreviewed references, with their line", () => {
    const refs = markForReview("@article{new, author={X}, title={New rain}, year={2024}}") + "\n@misc{bare, note={x}}\n@article{spare, author={Y}, title={Z}, year={1}}";
    const tex = wrap("One \\citep[p.~2]{new, gone}.\n% \\cite{hidden}\nTwo \\textcite{bare}.");
    const { findings } = checkPaper([f("main.tex", tex), f("refs.bib", refs)], "main.tex", none);
    expect(findings).toEqual([
      { level: "fix", text: "The citation “gone” isn't in your reference library.", path: "main.tex", line: 8 },
      { level: "fix", text: "You cite a suggested paper that you haven't reviewed yet: New rain", open: "review" },
      { level: "look", text: "The reference “bare” has no author or title or year.", path: "refs.bib", line: 4 },
      { level: "look", text: "1 reference is in your library but never cited, so it won't be printed: spare.", path: "refs.bib", line: 5 },
    ]);
  });

  it("says once when the library or the list itself is missing", () => {
    expect(texts([f("main.tex", wrap("\\cite{a} \\cite{b}"))])).toEqual(["fix: The reference library refs.bib isn't in the project."]);
    expect(texts([f("main.tex", wrap("\\cite{a} \\cite{b}", ""))])).toEqual(["fix: The paper cites sources but has no reference list, so the citations will print as question marks."]);
    expect(texts([f("main.tex", wrap("\\cite{a}", "\\begin{thebibliography}{9}\\bibitem{a} A.\\end{thebibliography}"))])).toEqual([]);
  });

  it("follows \\input and checks figures, labels and leftovers in every file", () => {
    const main = wrap("\\input{sections/one}\n\\input{sections/two.tex}\n\\input{lost}", "");
    const one = "Text.\n\\begin{figure}\n\\includegraphics{a.png}\n\\caption{The \\emph{first} rains}\n\\label{fig:a}\n\\end{figure}\nSee \\ref{fig:b}.\n";
    const two = "\\begin{table}\\begin{tabular}{l}x\\end{tabular}\\end{table}\n\\includegraphics{nowhere}\nTODO write this\n\\begin{verbatim}\nTODO \\ref{zzz}\n\\end{verbatim}\n\\label{fig:a}";
    const { findings } = checkPaper([f("main.tex", main), f("sections/one.tex", one), f("sections/two.tex", two), f("a.png"), f("b.png"), f("notes.tex", "TODO")], "main.tex", none);
    expect(findings.map((x) => [x.text, x.path, x.line])).toEqual([
      ["The file lost is read into the paper but isn't in the project.", "main.tex", 10],
      ["The label “fig:a” is used twice, so references to it may show the wrong number.", "sections/two.tex", 7],
      ["Nothing is labelled “fig:b”, so this reference will print as question marks.", "sections/one.tex", 7],
      ["The picture nowhere isn't in the project.", "sections/two.tex", 2],
      ["The figure “The first rains” is never mentioned in the text.", "sections/one.tex", 2],
      ["This table has no caption.", "sections/two.tex", 1],
      ["This table is never mentioned in the text.", "sections/two.tex", 1],
      ["1 picture is in the project but not in the paper: b.png.", undefined, undefined],
      ["“TODO” is still in the text.", "sections/two.tex", 3],
    ]);
  });

  it("knows \\graphicspath, subfigures, cref lists and code listing labels", () => {
    const tex = `\\graphicspath{{img/}{other/}}\n${wrap("\\cref{fig:a,lst:x} \\href{http://x}{y}\n\\begin{figure*}\\subfloat[]{\\includegraphics{p}\\label{fig:a}}\\caption{P}\\label{fig:all}\\end{figure*}\n\\begin{lstlisting}[label=lst:x]\ncode\n\\end{lstlisting}", "")}`;
    expect(texts([f("main.tex", tex), f("other/p.pdf")])).toEqual([]);
  });

  it("compares the length with the limits and mentions open comments", () => {
    const tex = wrap("one two three four five six", "");
    expect(texts([f("main.tex", tex)], { words: 4, abstractWords: 2 }, 2)).toEqual([
      "look: 2 comments are still open.",
      "fix: The paper has 6 words, 2 over your limit of 4.",
      "fix: The abstract has 3 words, 1 over your limit of 2.",
    ]);
  });

  it("does not trip over the Studio's own templates", () => {
    for (const t of RESEARCH_TEMPLATES) {
      const entries = (t.entries as { path: string; kind: string; content: string }[]).filter((e) => e.kind === "file");
      const root = entries.find((e) => /\\documentclass/.test(e.content));
      if (!root) continue;
      const bad = checkPaper(entries, root.path, none).findings.filter((x) => x.level === "fix" && !/still in the text/.test(x.text));
      expect([t.slug, bad]).toEqual([t.slug, []]);
    }
  });
});

describe("words", () => {
  it("counts what is read as text", () => {
    expect(countPaperWords("We \\textbf{found that} rain~fell in $x^2$ areas \\cite[see][p. 2]{a} (Figure~\\ref{b}), 3.5 mm.")).toBe(10);
    expect(countPaperWords("\\section{Na\\\"ive caf\\'{e}} it's well-known % not this\n\\begin{equation}a b\\end{equation}\\[c d\\] end")).toBe(5);
    expect(countPaperWords("\\begin{tabular}{l}a & b\\\\\\end{tabular} \\url{http://x.y} costs \\$5 and 10\\%")).toBe(4);
  });
});
