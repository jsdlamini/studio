// LaTeX commands, environments and symbols offered while typing and in the
// symbol palette. In `insert`, "|" marks where the cursor goes.

export type LatexCommand = { label: string; insert: string; detail: string; aliases?: string[] };

export const LATEX_COMMANDS: LatexCommand[] = [
  { label: "section", insert: "section{|}", detail: "Section heading", aliases: ["heading"] },
  { label: "subsection", insert: "subsection{|}", detail: "Subsection heading" },
  { label: "subsubsection", insert: "subsubsection{|}", detail: "Subsubsection heading" },
  { label: "chapter", insert: "chapter{|}", detail: "Chapter heading" },
  { label: "paragraph", insert: "paragraph{|}", detail: "Paragraph heading" },
  { label: "textbf", insert: "textbf{|}", detail: "Bold text", aliases: ["bold"] },
  { label: "textit", insert: "textit{|}", detail: "Italic text", aliases: ["italic"] },
  { label: "emph", insert: "emph{|}", detail: "Emphasis" },
  { label: "underline", insert: "underline{|}", detail: "Underlined text" },
  { label: "texttt", insert: "texttt{|}", detail: "Typewriter text" },
  { label: "footnote", insert: "footnote{|}", detail: "Footnote" },
  { label: "cite", insert: "cite{|}", detail: "Citation" },
  { label: "citep", insert: "citep{|}", detail: "Citation in brackets" },
  { label: "citet", insert: "citet{|}", detail: "Citation in the sentence" },
  { label: "ref", insert: "ref{|}", detail: "Cross-reference" },
  { label: "eqref", insert: "eqref{|}", detail: "Equation reference" },
  { label: "label", insert: "label{|}", detail: "Reference label" },
  { label: "caption", insert: "caption{|}", detail: "Caption" },
  { label: "href", insert: "href{|}{link text}", detail: "Hyperlink" },
  { label: "url", insert: "url{|}", detail: "Web address" },
  { label: "item", insert: "item |", detail: "List item" },
  { label: "includegraphics", insert: "includegraphics[width=0.8\\linewidth]{|}", detail: "Insert image", aliases: ["image"] },
  { label: "fromcode", insert: "fromcode{|}", detail: "Number from your Python code", aliases: ["result"] },
  { label: "tablefromcode", insert: "tablefromcode{|}", detail: "Table from your Python code" },
  { label: "input", insert: "input{|}", detail: "Insert another file" },
  { label: "usepackage", insert: "usepackage{|}", detail: "Load a package" },
  { label: "documentclass", insert: "documentclass{|}", detail: "Document type" },
  { label: "title", insert: "title{|}", detail: "Title" },
  { label: "author", insert: "author{|}", detail: "Author" },
  { label: "date", insert: "date{|}", detail: "Date" },
  { label: "maketitle", insert: "maketitle", detail: "Print the title" },
  { label: "tableofcontents", insert: "tableofcontents", detail: "Table of contents" },
  { label: "bibliography", insert: "bibliography{|}", detail: "Reference list" },
  { label: "bibliographystyle", insert: "bibliographystyle{|}", detail: "Reference style" },
  { label: "newcommand", insert: "newcommand{\\|}{}", detail: "Make your own command" },
  { label: "newpage", insert: "newpage", detail: "Start a new page" },
  { label: "centering", insert: "centering", detail: "Center the contents" },
  { label: "begin{figure}", insert: "begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{|}\n  \\caption{Figure caption}\n  \\label{fig:key}\n\\end{figure}", detail: "Figure", aliases: ["figure"] },
  { label: "begin{table}", insert: "begin{table}[htbp]\n  \\centering\n  \\caption{Table caption}\n  \\label{tab:key}\n  \\begin{tabular}{lcc}\n    \\toprule\n    Item & A & B \\\\\n    \\midrule\n    | &  &  \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}", detail: "Table", aliases: ["table"] },
  { label: "begin{itemize}", insert: "begin{itemize}\n  \\item |\n\\end{itemize}", detail: "Bullet list", aliases: ["itemize", "bullets"] },
  { label: "begin{enumerate}", insert: "begin{enumerate}\n  \\item |\n\\end{enumerate}", detail: "Numbered list", aliases: ["enumerate", "numbered"] },
  { label: "begin{equation}", insert: "begin{equation}\n  |\n\\end{equation}", detail: "Equation", aliases: ["equation"] },
  { label: "begin{align}", insert: "begin{align}\n  |\n\\end{align}", detail: "Aligned equations", aliases: ["align"] },
  { label: "begin{abstract}", insert: "begin{abstract}\n  |\n\\end{abstract}", detail: "Abstract", aliases: ["abstract"] },
  { label: "begin{quote}", insert: "begin{quote}\n  |\n\\end{quote}", detail: "Quotation", aliases: ["quote"] },
  { label: "begin{verbatim}", insert: "begin{verbatim}\n|\n\\end{verbatim}", detail: "Text exactly as typed", aliases: ["verbatim", "code"] },
  { label: "begin{cases}", insert: "begin{cases}\n  | & \\text{if } \\\\\n\\end{cases}", detail: "Cases", aliases: ["cases"] },
  { label: "begin{pmatrix}", insert: "begin{pmatrix}\n  | &  \\\\\n   &  \n\\end{pmatrix}", detail: "Matrix", aliases: ["matrix"] },
  { label: "frac", insert: "frac{|}{}", detail: "Fraction" },
  { label: "sqrt", insert: "sqrt{|}", detail: "Square root" },
  { label: "sum", insert: "sum_{|}^{}", detail: "Sum ∑" },
  { label: "int", insert: "int_{|}^{}", detail: "Integral ∫" },
  { label: "prod", insert: "prod_{|}^{}", detail: "Product ∏" },
  { label: "lim", insert: "lim_{|}", detail: "Limit" },
  { label: "text", insert: "text{|}", detail: "Words inside maths" },
  { label: "mathbf", insert: "mathbf{|}", detail: "Bold maths" },
  { label: "mathbb", insert: "mathbb{|}", detail: "Blackboard letters, like ℝ" },
  { label: "hat", insert: "hat{|}", detail: "Hat x̂" },
  { label: "bar", insert: "bar{|}", detail: "Bar x̄" },
  { label: "vec", insert: "vec{|}", detail: "Vector arrow" },
  { label: "left(", insert: "left( | \\right)", detail: "Brackets that grow" },
];

export const LATEX_ENVIRONMENTS = [
  "document", "itemize", "enumerate", "description", "figure", "table", "tabular", "equation", "equation*",
  "align", "align*", "abstract", "center", "quote", "verbatim", "cases", "matrix", "pmatrix", "bmatrix",
  "minipage", "frame", "block", "columns", "column", "theorem", "proof", "lstlisting", "algorithm",
];

/** [command, character, name]. `needs` is the package the symbol comes from. */
export type LatexSymbol = { tex: string; char: string; name: string; needs?: string };

const symbols = (text: string, needs?: string): LatexSymbol[] =>
  text.trim().split("\n").map((row) => {
    const [tex, char, ...name] = row.trim().split(" ");
    return { tex, char, name: name.join(" "), ...(needs ? { needs } : {}) };
  });

export const LATEX_SYMBOLS: { group: string; items: LatexSymbol[] }[] = [
  {
    group: "Greek",
    items: symbols(String.raw`
      \alpha α alpha
      \beta β beta
      \gamma γ gamma
      \delta δ delta
      \epsilon ϵ epsilon
      \varepsilon ε epsilon
      \zeta ζ zeta
      \eta η eta
      \theta θ theta
      \iota ι iota
      \kappa κ kappa
      \lambda λ lambda
      \mu μ mu
      \nu ν nu
      \xi ξ xi
      \pi π pi
      \rho ρ rho
      \sigma σ sigma
      \tau τ tau
      \phi ϕ phi
      \varphi φ phi
      \chi χ chi
      \psi ψ psi
      \omega ω omega
      \Gamma Γ capital gamma
      \Delta Δ capital delta
      \Theta Θ capital theta
      \Lambda Λ capital lambda
      \Pi Π capital pi
      \Sigma Σ capital sigma
      \Phi Φ capital phi
      \Psi Ψ capital psi
      \Omega Ω capital omega`),
  },
  {
    group: "Operators",
    items: [
      ...symbols(String.raw`
      \times × times multiply
      \div ÷ divide
      \cdot ⋅ dot multiply
      \pm ± plus or minus
      \mp ∓ minus or plus
      \sum ∑ sum
      \prod ∏ product
      \int ∫ integral
      \oint ∮ contour integral
      \partial ∂ partial derivative
      \nabla ∇ nabla gradient
      \infty ∞ infinity
      \circ ∘ composed with
      \oplus ⊕ exclusive or
      \otimes ⊗ tensor product`),
    ],
  },
  {
    group: "Relations",
    items: symbols(String.raw`
      \leq ≤ less than or equal
      \geq ≥ greater than or equal
      \neq ≠ not equal
      \approx ≈ approximately
      \equiv ≡ equivalent
      \sim ∼ similar distributed as
      \propto ∝ proportional
      \ll ≪ much less
      \gg ≫ much greater
      \perp ⟂ perpendicular
      \parallel ∥ parallel
      \mid ∣ divides given`),
  },
  {
    group: "Sets and logic",
    items: [
      ...symbols(String.raw`
      \in ∈ in element of
      \notin ∉ not in
      \subset ⊂ subset
      \subseteq ⊆ subset or equal
      \cup ∪ union
      \cap ∩ intersection
      \emptyset ∅ empty set
      \forall ∀ for all
      \exists ∃ there exists
      \neg ¬ not
      \land ∧ and
      \lor ∨ or`),
      ...symbols(String.raw`
      \therefore ∴ therefore
      \because ∵ because
      \mathbb{R} ℝ real numbers
      \mathbb{N} ℕ natural numbers
      \mathbb{Z} ℤ integers`, "amssymb"),
    ],
  },
  {
    group: "Arrows",
    items: symbols(String.raw`
      \rightarrow → right arrow to
      \leftarrow ← left arrow
      \leftrightarrow ↔ both ways arrow
      \Rightarrow ⇒ implies
      \Leftarrow ⇐ implied by
      \Leftrightarrow ⇔ if and only if
      \mapsto ↦ maps to
      \uparrow ↑ up arrow
      \downarrow ↓ down arrow`),
  },
  {
    group: "Other",
    items: symbols(String.raw`
      \ldots … dots
      \cdots ⋯ centred dots
      \vdots ⋮ vertical dots
      \degree ° degree
      \hbar ℏ h bar
      \ell ℓ script l
      \angle ∠ angle
      \dagger † dagger`).map((s) => (s.tex === "\\degree" ? { ...s, needs: "gensymb" } : s)),
  },
];

/** Is `pos` inside $...$, \(...\), \[...\] or a maths environment? */
export function inLatexMath(source: string, pos: number): boolean {
  const before = source
    .slice(Math.max(0, pos - 8000), pos)
    .replace(/(^|[^\\])%.*$/gm, "$1")
    .replace(/\\\\/g, "  ")
    .replace(/\\\$/g, "  ");
  // A blank line always ends inline maths, so only the current paragraph counts.
  const paragraph = before.slice(before.lastIndexOf("\n\n") + 1);
  const dollars = paragraph.replace(/\$\$/g, "").split("$").length - 1;
  if (dollars % 2 === 1) return true;
  if ((paragraph.split("$$").length - 1) % 2 === 1) return true;
  if (before.lastIndexOf("\\(") > before.lastIndexOf("\\)") || before.lastIndexOf("\\[") > before.lastIndexOf("\\]")) return true;
  const open = [...before.matchAll(/\\(begin|end)\{(equation|align|gather|multline|displaymath|math|eqnarray)\*?\}/g)].at(-1);
  return open?.[1] === "begin";
}

/** Adds \usepackage{name} after the last one, when the document lacks it. */
export function ensurePackages(source: string, names: string[]): string {
  let out = source;
  for (const name of new Set(names)) {
    const loaded = new RegExp(`\\\\usepackage(?:\\[[^\\]]*\\])?\\{[^}]*\\b${name}\\b[^}]*\\}`).test(out);
    if (loaded || !/\\begin\{document\}/.test(out)) continue;
    const head = out.slice(0, out.indexOf("\\begin{document}"));
    const last = [...head.matchAll(/\\usepackage(?:\[[^\]]*\])?\{[^}]*\}[^\n]*\n|\\documentclass(?:\[[^\]]*\])?\{[^}]*\}[^\n]*\n/g)].at(-1);
    if (!last) continue;
    const at = last.index + last[0].length;
    out = `${out.slice(0, at)}\\usepackage{${name}}\n${out.slice(at)}`;
  }
  return out;
}

const ESCAPES: Record<string, string> = { "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
const escapeCell = (cell: string) => cell.trim().replace(/[\\~^&%$#_{}]/g, (c) => ESCAPES[c] ?? `\\${c}`);

/** Builds a table from rows of plain text. The first row is the heading. */
export function buildLatexTable(rows: string[][], options: { caption?: string; label?: string; align?: ("l" | "c" | "r")[] } = {}): string {
  const width = Math.max(1, ...rows.map((r) => r.length));
  const line = (row: string[]) => `    ${Array.from({ length: width }, (_, i) => escapeCell(row[i] ?? "")).join(" & ")} \\\\`;
  const [head, ...body] = rows;
  const align = Array.from({ length: width }, (_, i) => options.align?.[i] ?? "l").join("");
  return [
    "\\begin{table}[htbp]",
    "  \\centering",
    `  \\caption{${options.caption ? escapeCell(options.caption) : "Table caption"}}`,
    `  \\label{tab:${(options.label || options.caption || "key").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "key"}}`,
    `  \\begin{tabular}{${align}}`,
    "    \\toprule",
    line(head ?? []),
    "    \\midrule",
    ...body.map(line),
    "    \\bottomrule",
    "  \\end{tabular}",
    "\\end{table}",
    "",
  ].join("\n");
}
