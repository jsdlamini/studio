export type DiffLine = { type: "same" | "add" | "remove"; text: string };

/** What changed from the old text to the new one, line by line. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const before = oldText.split("\n");
  const after = newText.split("\n");
  // Most of a file is usually untouched. Comparing only the part in between
  // keeps long papers quick.
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  const same = (text: string): DiffLine => ({ type: "same", text });
  const oldLines = before.slice(start, before.length - end);
  const newLines = after.slice(start, after.length - end);
  return [...before.slice(0, start).map(same), ...changed(oldLines, newLines), ...before.slice(before.length - end).map(same)];
}

const MAX_CELLS = 16_000_000;

function changed(oldLines: string[], newLines: string[]): DiffLine[] {
  const m = oldLines.length;
  const n = newLines.length;
  // Two very different long files: matching them up would freeze the page.
  if (m * n > MAX_CELLS) {
    return [...oldLines.map((text): DiffLine => ({ type: "remove", text })), ...newLines.map((text): DiffLine => ({ type: "add", text }))];
  }
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = oldLines[i] === newLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && oldLines[i] === newLines[j]) {
      result.push({ type: "same", text: oldLines[i] });
      i += 1; j += 1;
    } else if (j >= n || (i < m && dp[i + 1][j] >= dp[i][j + 1])) {
      result.push({ type: "remove", text: oldLines[i] });
      i += 1;
    } else {
      result.push({ type: "add", text: newLines[j] });
      j += 1;
    }
  }
  return result;
}

/** The changes with a few lines around each. `skipped` counts unchanged lines left out before a line. */
export function changesOnly(lines: DiffLine[], around = 2): (DiffLine & { skipped: number })[] {
  const near = lines.map(() => false);
  lines.forEach((line, i) => {
    if (line.type !== "same") for (let k = Math.max(0, i - around); k <= Math.min(lines.length - 1, i + around); k += 1) near[k] = true;
  });
  const out: (DiffLine & { skipped: number })[] = [];
  let skipped = 0;
  lines.forEach((line, i) => {
    if (!near[i]) { skipped += 1; return; }
    out.push({ ...line, skipped });
    skipped = 0;
  });
  return out;
}
