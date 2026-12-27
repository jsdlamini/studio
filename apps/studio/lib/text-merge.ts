// Three-way merge for live collaboration: keeps both people's edits when they
// change different places, instead of one copy replacing the other.

type Hunk = { from: number; to: number; lines: string[] };

const splitLines = (text: string) => text.split(/(?<=\n)/);

/** Changes that turn `a` into `b`, as replaced line ranges of `a`. */
function diff(a: string[], b: string[]): Hunk[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const n = endA - start;
  const m = endB - start;
  if (!n && !m) return [];
  if (!n || !m || n * m > 1_500_000) return [{ from: start, to: endA, lines: b.slice(start, endB) }];

  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i * width + j] =
        a[start + i] === b[start + j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      i += 1;
      j += 1;
      continue;
    }
    const hunk: Hunk = { from: start + i, to: start + i, lines: [] };
    while ((i < n || j < m) && !(i < n && j < m && a[start + i] === b[start + j])) {
      if (j >= m || (i < n && lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) i += 1;
      else hunk.lines.push(b[start + j++]);
    }
    hunk.to = start + i;
    hunks.push(hunk);
  }
  return hunks;
}

/** Both changed the same lines: combine by character if they don't touch. */
function mergeChunk(base: string, mine: string, theirs: string): string {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const edit = (text: string) => {
    let from = 0;
    while (from < base.length && from < text.length && base[from] === text[from]) from += 1;
    let to = base.length;
    let end = text.length;
    while (to > from && end > from && base[to - 1] === text[end - 1]) {
      to -= 1;
      end -= 1;
    }
    return { from, to, text: text.slice(from, end) };
  };
  const a = edit(mine);
  const b = edit(theirs);
  if (a.from === b.from && a.to === b.to && a.from === a.to) {
    return base.slice(0, a.from) + a.text + b.text + base.slice(a.to);
  }
  const [first, second] = a.from <= b.from ? [a, b] : [b, a];
  if (first.to <= second.from) {
    return base.slice(0, first.from) + first.text + base.slice(first.to, second.from) + second.text + base.slice(second.to);
  }
  // The same words were changed in two ways. Keep what this person typed.
  return mine;
}

export function mergeText(base: string, mine: string, theirs: string): string {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const lines = splitLines(base);
  const a = diff(lines, splitLines(mine));
  const b = diff(lines, splitLines(theirs));
  let out = "";
  let at = 0;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const from = Math.min(a[i]?.from ?? Infinity, b[j]?.from ?? Infinity);
    out += lines.slice(at, from).join("");
    let to = from;
    const mineHunks: Hunk[] = [];
    const theirHunks: Hunk[] = [];
    // Collect every change that overlaps this one.
    for (;;) {
      if (i < a.length && (a[i].from < to || a[i].from === from)) {
        to = Math.max(to, a[i].to);
        mineHunks.push(a[i++]);
      } else if (j < b.length && (b[j].from < to || b[j].from === from)) {
        to = Math.max(to, b[j].to);
        theirHunks.push(b[j++]);
      } else break;
    }
    const build = (hunks: Hunk[]) => {
      let text = "";
      let pos = from;
      for (const h of hunks) {
        text += lines.slice(pos, h.from).join("") + h.lines.join("");
        pos = h.to;
      }
      return text + lines.slice(pos, to).join("");
    };
    out += mergeChunk(lines.slice(from, to).join(""), build(mineHunks), build(theirHunks));
    at = to;
  }
  return out + lines.slice(at).join("");
}
