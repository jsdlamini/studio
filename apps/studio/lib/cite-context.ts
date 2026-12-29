// Works out what the researcher is writing about at the cursor, so papers can
// be suggested for it, and where the citation goes.

const STOP = new Set(
  ("about above after again against almost along already also although always among another around because been before being below between both cannot could does doing down during each either enough especially even ever every first found from further furthermore given have having hence here however into itself just known large less likely made mainly many might more moreover most much must namely near need never next often only onto other otherwise over particular particularly perhaps quite rather recent recently same second several shall should show showed shown shows significant significantly similar since small some still study such suggest suggests than that their them then there therefore these they this those three through thus together toward towards under until upon used using various very well were what when where whether which while whose will with within without would yet your paper section figure table results result method methods approach research researchers authors work based different important many number able across and are but can did for had has her him his how its may nor not now one our out own per see she the too two was who why you").split(" ")
);

export type CiteSpot =
  /** Inside \cite{…}: what is typed there is the search. */
  | { kind: "cite"; words: string[]; from: number; to: number }
  /** A sentence with no citation. `text` is how to find it again later. */
  | { kind: "sentence"; words: string[]; text: string; from: number };

export function keyWords(text: string): string[] {
  const plain = text
    .replace(/\\(?:ref|eqref|autoref|cref|label|input|includegraphics|url|href)\*?(?:\[[^\]]*\])?\{[^}]*\}/g, " ")
    .replace(/\$[^$]*\$|\\\([\s\S]*?\\\)/g, " ")
    .replace(/\\[a-zA-Z]+\*?/g, " ");
  const seen = new Set<string>();
  for (const word of plain.match(/[\p{L}][\p{L}\p{N}-]*[\p{L}\p{N}]/gu) ?? []) {
    const w = word.toLowerCase();
    if ((w.length > 3 || /^\p{Lu}{2,}$/u.test(word)) && !STOP.has(w)) seen.add(w);
  }
  return [...seen].slice(0, 12);
}

const COMMAND_LINE = /^\s*\\(?:begin|end|(?:sub)*section|chapter|paragraph|title|author|date|label|caption|item\s*$|usepackage|documentclass|input|include|bibliography|maketitle|newcommand)/;
const NO_PROSE = /\\begin\{(equation|align|gather|multline|eqnarray|tabular|tikzpicture|verbatim|lstlisting|thebibliography|displaymath|math)\*?\}/g;

export function citeSpot(doc: string, pos: number): CiteSpot | null {
  const lineStart = doc.lastIndexOf("\n", pos - 1) + 1;
  const before = doc.slice(lineStart, pos);
  if (/(?:^|[^\\])%/.test(before)) return null;

  const cite = /\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^{}]*)$/.exec(before);
  if (cite) {
    const typed = cite[1].slice(cite[1].lastIndexOf(",") + 1);
    const from = pos - typed.trimStart().length;
    const rest = /^[^,{}\n]*/.exec(doc.slice(pos))![0];
    return { kind: "cite", words: keyWords(typed.replace(/[_:]/g, " ")), from, to: pos + (doc[pos + rest.length] === "}" || doc[pos + rest.length] === "," ? rest.length : 0) };
  }

  const start = doc.indexOf("\\begin{document}");
  if (start !== -1 && pos < start) return null;
  const end = doc.indexOf("\\end{document}");
  if (end !== -1 && pos > end) return null;
  for (const m of doc.slice(0, pos).matchAll(NO_PROSE)) {
    if (doc.indexOf(`\\end{${m[0].slice(7)}`, m.index) >= pos || doc.indexOf(`\\end{${m[0].slice(7)}`, m.index) === -1) return null;
  }

  // The paragraph: up to a blank line or a line that is only a command.
  let from = lineStart;
  if (COMMAND_LINE.test(doc.slice(lineStart, (doc + "\n").indexOf("\n", pos)))) return null;
  while (from > 0) {
    const above = doc.lastIndexOf("\n", from - 2) + 1;
    const line = doc.slice(above, from - 1);
    if (!line.trim() || COMMAND_LINE.test(line)) break;
    from = above;
  }
  let to = pos;
  while (to < doc.length && !/^\n\s*(?:\n|\\(?:begin|end|(?:sub)*section|chapter))/.test(doc.slice(to, to + 40))) to++;

  // The sentence the cursor is in, or the one just finished.
  const paragraph = doc.slice(from, to);
  const at = pos - from;
  const ends: number[] = [];
  for (const m of paragraph.matchAll(/[.!?](?=[\s}]|$)/g)) {
    if (!/(?:\b(?:al|e\.g|i\.e|cf|Fig|Figs|Eq|Eqs|Dr|Prof|vs|etc|No|approx|ca)|\b\p{Lu})$/u.test(paragraph.slice(Math.max(0, m.index - 8), m.index))) ends.push(m.index + 1);
  }
  const typed = paragraph.slice(0, at).trimEnd().length;
  const first = ends.filter((e) => e < typed).at(-1) ?? 0;
  const last = ends.find((e) => e >= typed) ?? paragraph.length;
  const raw = paragraph.slice(first, last);
  const text = raw.trim();
  if (/\\[a-zA-Z]*cite/.test(text) || /^\s*[~\s]*\\[a-zA-Z]*cite/.test(paragraph.slice(last))) return null;
  const words = keyWords(text);
  if (words.length < 4) return null;
  return { kind: "sentence", words, text, from: from + first + raw.indexOf(text) };
}

/** The citation command the paper already uses most. */
export function citeCommand(text: string): string {
  const counts = new Map<string, number>();
  for (const m of text.matchAll(/\\(cite|citep|parencite|autocite)\b/g)) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "cite";
}

/** The edit that puts a citation in, or null when the sentence is gone. */
export function citeEdit(doc: string, spot: CiteSpot, key: string, command: string): { from: number; to: number; insert: string } | null {
  if (spot.kind === "cite") {
    // Only while the cursor's \cite{…} still stands there.
    if (!/\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^{}]*$/.test(doc.slice(Math.max(0, spot.from - 300), spot.from))) return null;
    const typed = /^[^,{}\n]*/.exec(doc.slice(spot.from))![0];
    const after = doc[spot.from + typed.length];
    if (after === "}" || after === ",") return { from: spot.from, to: spot.from + typed.length, insert: key };
    return { from: spot.from, to: spot.to, insert: `${key}}` };
  }
  const at = doc.startsWith(spot.text, spot.from) ? spot.from : doc.indexOf(spot.text);
  if (at === -1) return null;
  const mark = /[.!?]$/.test(spot.text) ? 1 : 0;
  const end = at + spot.text.length - mark;
  return { from: end, to: end, insert: `~\\${command}{${key}}` };
}

/** Takes one key out of every citation, and the citation too when it is empty. */
export function removeCitation(text: string, key: string): string {
  return text.replace(/([~ ]?)(\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*)\{([^{}]*)\}/g, (all, space: string, command: string, keys: string, at: number) => {
    const list = keys.split(",").map((k) => k.trim());
    if (!list.includes(key)) return all;
    const left = list.filter((k) => k && k !== key);
    return left.length ? `${space}${command}{${left.join(",")}}` : /^\w/.test(text.slice(at + all.length)) ? " ".repeat(space.length) : "";
  });
}

const withoutComments = (tex: string) => tex.replace(/(^|[^\\])%.*$/gm, (s, a: string) => a + " ".repeat(s.length - a.length));
export const hasReferenceList = (tex: string) =>
  /\\(?:bibliography|printbibliography|addbibresource)\b|\\begin\{thebibliography\}|\{biblatex\}/.test(withoutComments(tex));

/** Adds the lines that print the reference list, if the paper has none. */
export function withReferenceList(tex: string, bibPath: string): { from: number; insert: string } | null {
  if (hasReferenceList(tex)) return null;
  const active = withoutComments(tex);
  const end = active.lastIndexOf("\\end{document}");
  if (end === -1) return null;
  return { from: end, insert: `\\bibliographystyle{plain}\n\\bibliography{${bibPath.replace(/\.bib$/i, "")}}\n\n` };
}
