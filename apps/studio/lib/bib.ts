// Reading and adding to a project's BibTeX library.

type FileEntry = { path: string; kind: string; content: string };

/** The DOI inside whatever was pasted: a link, "doi:10…", or the DOI itself. */
export function cleanDoi(input: string): string | null {
  let text = input.trim();
  try { text = decodeURIComponent(text); } catch { /* a stray % is fine */ }
  const found = /10\.\d{4,9}\/[^\s"<>{}|\\^`]+/.exec(text)?.[0].replace(/[.,;:]+$/, "");
  if (!found) return null;
  // "(see 10.1000/abc)" ends in a bracket that is not part of the DOI.
  return found.endsWith(")") && !found.includes("(") ? found.slice(0, -1) : found;
}

/** Where new references go: the library the paper already uses. */
export function libraryPath(entries: FileEntry[]): string {
  const bibs = entries.filter((e) => e.kind === "file" && /\.bib$/i.test(e.path)).map((e) => e.path);
  for (const e of entries) {
    if (e.kind !== "file" || !/\.tex$/i.test(e.path)) continue;
    const named = /^[^%\n]*\\(?:bibliography|addbibresource(?:\[[^\]]*\])?)\{([^}]+)\}/m.exec(e.content)?.[1].split(",")[0].trim();
    const match = named && bibs.find((p) => p === named || p === `${named}.bib` || p.endsWith(`/${named}`) || p.endsWith(`/${named}.bib`));
    if (match) return match;
  }
  return bibs.find((p) => p === "refs.bib") ?? bibs[0] ?? "refs.bib";
}

export type BibRecord = { key: string; start: number; end: number; text: string };

export function bibRecords(bib: string): BibRecord[] {
  const records: BibRecord[] = [];
  const start = /@(\w+)\s*\{\s*([^,\s{}]+)\s*,/g;
  for (let m = start.exec(bib); m; m = start.exec(bib)) {
    let depth = 0;
    let end = bib.indexOf("{", m.index);
    for (; end < bib.length; end++) {
      if (bib[end] === "\\") end++;
      else if (bib[end] === "{") depth++;
      else if (bib[end] === "}" && --depth === 0) { end++; break; }
    }
    records.push({ key: m[2], start: m.index, end, text: bib.slice(m.index, end) });
    start.lastIndex = Math.max(end, start.lastIndex);
  }
  return records;
}

const doiOf = (record: string) => cleanDoi(/\bdoi\s*=\s*[{"]([^}"]+)/i.exec(record)?.[1] ?? "")?.toLowerCase() ?? null;

/** Adds a record once. The same DOI is reused, and a taken key gets a letter. */
export function addToLibrary(bib: string, record: string): { bib: string; key: string; added: boolean } | null {
  const [incoming] = bibRecords(record);
  if (!incoming) return null;
  const existing = bibRecords(bib);
  const doi = doiOf(incoming.text);
  const same = doi ? existing.find((r) => doiOf(r.text) === doi) : undefined;
  if (same) return { bib, key: same.key, added: false };
  const taken = new Set(existing.map((r) => r.key.toLowerCase()));
  // Accents and punctuation in a key stop some LaTeX engines.
  const base = incoming.key.normalize("NFD").replace(/[^\w:-]/g, "") || "ref";
  let key = base;
  for (let i = 0; taken.has(key.toLowerCase()); i++) key = i < 26 ? `${base}${String.fromCharCode(97 + i)}` : `${base}-${i}`;
  const text = incoming.text.replace(incoming.key, () => key);
  return { bib: `${bib.trimEnd()}${bib.trim() ? "\n\n" : ""}${text}\n`, key, added: true };
}

// ── References waiting for review ───────────────────────────────────────
// A suggested paper carries this field in the .bib file until the researcher
// confirms it, so the star survives saving, sharing and exporting. BibTeX and
// biber both skip fields they don't know.
const REVIEW_FIELD = "studio-status = {to review}";
const REVIEW = /,?[ \t]*\n?[ \t]*studio-status\s*=\s*\{to review\}/;

export const markForReview = (record: string) => record.replace(/,?\s*\}\s*$/, `,\n  ${REVIEW_FIELD}\n}`);

export type LibraryPaper = { key: string; title: string; authors: string; year: string; doi: string | null };

const plain = (text: string) => text.replace(/\\([&%#_$])/g, "$1").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
export function bibField(record: string, name: string): string {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:\\{((?:[^{}]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*)\\}|"([^"]*)"|(\\d+))`, "i").exec(record);
  return plain(m?.[1] ?? m?.[2] ?? m?.[3] ?? "");
}

export function papersToReview(bib: string): LibraryPaper[] {
  if (!bib.includes("studio-status")) return [];
  return bibRecords(bib).filter((r) => REVIEW.test(r.text)).map((r) => ({
    key: r.key,
    title: bibField(r.text, "title") || r.key,
    authors: bibField(r.text, "author").split(/ and /).map((a) => a.split(",")[0]).slice(0, 3).join(", "),
    year: bibField(r.text, "year"),
    doi: cleanDoi(bibField(r.text, "doi")),
  }));
}

const editRecord = (bib: string, key: string, change: (text: string) => string) => {
  const record = bibRecords(bib).find((r) => r.key === key);
  return record ? bib.slice(0, record.start) + change(record.text) + bib.slice(record.end) : bib;
};
export const confirmReference = (bib: string, key: string) => editRecord(bib, key, (t) => t.replace(REVIEW, ""));
export const removeReference = (bib: string, key: string) => {
  const next = editRecord(bib, key, () => "").replace(/\n{3,}/g, "\n\n").trim();
  return next ? `${next}\n` : "";
};

/** Publishers send titles with web markup and bare & signs, which stop LaTeX. */
export function tidyRecord(record: string): string {
  return record
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/<\/?(?:i|b|em|strong|sub|sup|scp|jats:\w+|mml:\w+)\b[^>]*>/gi, "")
    .replace(/\b(\w+)(\s*=\s*)(\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|"[^"]*")/g, (all, name: string, eq: string, value: string) =>
      /^(?:doi|url)$/i.test(name) ? all : name + eq + value.replace(/(^|[^\\])([&%#])/g, "$1\\$2")
    );
}
