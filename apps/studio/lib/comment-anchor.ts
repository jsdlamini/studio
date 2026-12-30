// Keeps a comment on the words it is about while the paper changes around it.

export type Anchor = { quote: string; before: string; after: string; position: number };
export type Span = { from: number; to: number };

const CONTEXT = 40;
export const MAX_QUOTE = 5000;

export const anchorAt = (doc: string, { from, to }: Span): Anchor => ({
  quote: doc.slice(from, to),
  before: doc.slice(Math.max(0, from - CONTEXT), from),
  after: doc.slice(to, to + CONTEXT),
  position: from,
});

function sameEnd(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
function sameStart(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** Where the words are now, or null when they are gone. */
export function findAnchor(doc: string, anchor: Anchor): Span | null {
  const { quote, before, after, position } = anchor;
  if (!quote) return null;
  let best: { from: number; score: number; far: number } | null = null;
  for (let at = doc.indexOf(quote); at !== -1; at = doc.indexOf(quote, at + 1)) {
    const score =
      sameEnd(before, doc.slice(Math.max(0, at - CONTEXT), at)) + sameStart(after, doc.slice(at + quote.length, at + quote.length + CONTEXT));
    const far = Math.abs(at - position);
    if (!best || score > best.score || (score === best.score && far < best.far)) best = { from: at, score, far };
  }
  // A short word such as "the" is everywhere, so it also needs its neighbours.
  if (best && (quote.length >= 20 || best.score >= Math.min(12, before.length + after.length))) return { from: best.from, to: best.from + quote.length };

  // The words themselves were edited: use what stands on both sides of them.
  if (before.trim().length < 10 || after.trim().length < 10) return null;
  const left = doc.indexOf(before);
  if (left === -1 || doc.indexOf(before, left + 1) !== -1) return null;
  const from = left + before.length;
  const to = doc.indexOf(after, from);
  return to > from && to - from <= quote.length * 3 + 200 ? { from, to } : null;
}

export type DiffPart = { kind: "same" | "out" | "in"; text: string };

/** Word by word, what a suggested change takes out and puts in. */
export function wordDiff(before: string, after: string): DiffPart[] {
  const a = before.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];
  const b = after.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];
  const parts: DiffPart[] = [];
  const add = (kind: DiffPart["kind"], text: string) => {
    if (!text) return;
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += text;
    else parts.push({ kind, text });
  };
  if (a.length * b.length > 1_000_000) {
    add("out", before);
    add("in", after);
    return parts;
  }
  const w = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * w + j] = a[i] === b[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    // A lone space between two changed words reads better as part of the change.
    if (i < a.length && j < b.length && a[i] === b[j]) add("same", a[i++] && b[j++]);
    else if (i < a.length && (j >= b.length || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) add("out", a[i++]);
    else add("in", b[j++]);
  }
  const merged: DiffPart[] = [];
  for (let k = 0; k < parts.length; ) {
    if (parts[k].kind === "same") { merged.push(parts[k++]); continue; }
    let out = "";
    let put = "";
    while (k < parts.length && (parts[k].kind !== "same" || (!parts[k].text.trim() && k + 1 < parts.length))) {
      const { kind, text } = parts[k++];
      if (kind !== "in") out += text;
      if (kind !== "out") put += text;
    }
    if (out) merged.push({ kind: "out", text: out });
    if (put) merged.push({ kind: "in", text: put });
  }
  return merged;
}
