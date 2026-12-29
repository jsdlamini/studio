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
