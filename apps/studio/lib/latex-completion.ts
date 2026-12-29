import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";

export type EditorLanguage = "latex" | "python" | "cpp";

export type EditorCompletionContext = {
  bibKeys: string[];
  /** Author, year and title for each key, so references can be found by any of them. */
  bibDetails?: Record<string, string>;
  labels: string[];
  figures: string[];
  /** Variables in the project's Python files, with their last value. */
  results?: { name: string; detail: string }[];
};

/**
 * Completion source for LaTeX-only completions: `\cite{…}`, `\ref{…}` and
 * `\includegraphics{…}` (and their common variants). Returns null for any
 * other context so that normal language completions (e.g. Python/C++ keywords)
 * still run.
 */
export function latexCompletionSource(
  context: CompletionContext,
  data: EditorCompletionContext | undefined
): CompletionResult | null {
  const { state, pos } = context;
  const line = state.doc.lineAt(pos);
  const lineBefore = state.doc.sliceString(line.from, pos);
  const m = /\\(cite|citep|citet|parencite|ref|eqref|includegraphics)\*?\{([^{}\n]*)$/.exec(
    lineBefore
  );
  if (!m) {
    const fromCode = /\\(?:table)?fromcode(?:\[\d*\])?\{([\w/]*)$/.exec(lineBefore);
    if (!fromCode || !data?.results?.length) return null;
    return {
      from: pos - fromCode[1].length,
      options: data.results.map(({ name, detail }): Completion => ({ label: name, detail, type: "variable" })),
      validFor: /^[\w/]*$/,
    };
  }
  const command = m[1];
  // In \cite{one,two} only the part after the last comma is being typed.
  const partial = m[2].slice(m[2].lastIndexOf(",") + 1).trimStart();
  let list: string[] = [];
  if (command === "ref" || command === "eqref") list = data?.labels ?? [];
  else if (command === "includegraphics") list = data?.figures ?? [];
  else if (command === "cite" || command === "citep" || command === "citet" || command === "parencite")
    list = data?.bibKeys ?? [];
  else return null;
  if (!list.length) return null;
  return {
    from: pos - partial.length,
    options: list.flatMap((label): Completion[] => {
      const about = list === data?.bibKeys ? data?.bibDetails?.[label] : undefined;
      if (!about) return [{ label, type: "text" }];
      const words = about.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !label.toLowerCase().includes(w.toLowerCase()));
      return [
        { label, type: "text", detail: about.slice(0, 70) },
        // The same reference again under each word of its author and title.
        ...[...new Set(words)].slice(0, 14).map((w) => ({ label: w, displayLabel: label, apply: label, detail: about.slice(0, 70), type: "text", boost: -20 })),
      ];
    }),
    validFor: /^[^\s{},]*$/,
  };
}
