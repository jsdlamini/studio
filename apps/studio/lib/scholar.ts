// Looks papers up in the registers that issue DOIs: Crossref for most journals
// and books, DataCite for datasets and theses. Only fixed addresses are used,
// so a pasted DOI can never send the server somewhere else.
import { bibField, bibRecords, tidyRecord } from "./bib";
import { keyWords } from "./cite-context";

const HEADERS = { "User-Agent": "ResearchStudio/1.0" };
const API = "https://api.crossref.org/v1/works";

// Crossref answers one question at a time from callers it doesn't know. An
// address in CROSSREF_MAILTO (optional) moves us to its faster, polite queue.
const mailto = () => (process.env.CROSSREF_MAILTO ? `&mailto=${encodeURIComponent(process.env.CROSSREF_MAILTO)}` : "");

export class LookupError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function get(url: string): Promise<Response | null> {
  let res: Response;
  try {
    res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12_000) });
  } catch {
    throw new LookupError("The reference service did not answer. Try again in a moment.", 502);
  }
  if (res.status === 404 || res.status === 406) return null;
  if (res.status === 429) throw new LookupError("The reference service is busy. Try again in a minute.", 503);
  if (!res.ok) throw new LookupError("The reference service had a problem. Try again in a moment.", 502);
  return res;
}

export async function bibtexForDoi(doi: string): Promise<string | null> {
  const id = encodeURIComponent(doi);
  for (const url of [
    `https://api.crossref.org/v1/works/${id}/transform/application/x-bibtex`,
    `https://data.crosscite.org/application/x-bibtex/${id}`,
  ]) {
    const text = (await (await get(url))?.text())?.trim();
    if (text && bibRecords(text).length) return tidyRecord(text);
  }
  return null;
}

// ── Suggestions ─────────────────────────────────────────────────────────
export type Paper = {
  doi: string;
  title: string;
  authors: string[];
  year: number;
  venue: string;
  citedBy: number;
  /** Shared before other researchers checked it. */
  preprint: boolean;
};

type Work = {
  DOI?: string;
  type?: string;
  title?: string[];
  abstract?: string;
  author?: { family?: string; name?: string }[];
  issued?: { "date-parts"?: (number | null)[][] };
  "container-title"?: string[];
  publisher?: string;
  "is-referenced-by-count"?: number;
  "update-to"?: unknown[];
  "updated-by"?: { type?: string }[];
};

const KINDS = new Set(["journal-article", "proceedings-article", "book", "monograph", "edited-book", "book-chapter", "report", "dissertation", "posted-content"]);
const WITHDRAWN = /^(?:retraction|withdrawal|removal|partial_retraction|expression_of_concern)$/i;
const NOTICE = /^\W*(?:retract|withdraw|correction\b|corrigend|errat|expression of concern|editorial board|table of contents|front matter|index$|book review)/i;
const clean = (text = "") => text.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** "rainfall", "rainfalls" and "crops", "cropping" should meet. */
const stem = (word: string) => word.toLowerCase().replace(/(?:ings?|ed|ies|es|s|al|ally|ly)$/, "").slice(0, 9);

/** Keeps real, complete, standing papers that are truly about these words. */
export function choosePapers(works: Work[], words: string[]): Paper[] {
  const wanted = new Set(words.map(stem));
  const need = Math.min(wanted.size, Math.max(2, Math.ceil(wanted.size * 0.3)));
  const seen = new Set<string>();
  const scored: { paper: Paper; score: number }[] = [];
  works.forEach((w, rank) => {
    const title = clean(w.title?.[0]);
    const authors = (w.author ?? []).map((a) => clean(a.family ?? a.name)).filter(Boolean);
    const year = w.issued?.["date-parts"]?.[0]?.[0];
    if (!w.DOI || !title || !authors.length || !year || !KINDS.has(w.type ?? "")) return;
    if (NOTICE.test(title) || w["update-to"]?.length || w["updated-by"]?.some((u) => WITHDRAWN.test(u.type ?? ""))) return;
    if (seen.has(title.toLowerCase())) return;
    const about = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}-]+/gu) ?? []).map(stem));
    const inTitle = [...about(title)].filter((s) => wanted.has(s)).length;
    const all = [...about(`${title} ${clean(w.abstract)} ${authors.join(" ")} ${year}`)].filter((s) => wanted.has(s)).length;
    if (all < need || !inTitle) return;
    seen.add(title.toLowerCase());
    const citedBy = w["is-referenced-by-count"] ?? 0;
    const preprint = w.type === "posted-content";
    scored.push({
      paper: { doi: w.DOI, title, authors: authors.slice(0, 6), year, venue: clean(w["container-title"]?.[0] || w.publisher), citedBy, preprint },
      score: inTitle * 2 + all + Math.log10(1 + citedBy) - rank / 10 - (preprint ? 1 : 0),
    });
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, 5).map((s) => s.paper);
}

const cache = new Map<string, Paper[]>();
let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;

export async function suggestPapers(query: string): Promise<Paper[]> {
  const words = keyWords(query);
  if (words.length < 2) return [];
  const key = [...words].sort().join(" ");
  const known = cache.get(key);
  if (known) return known;
  if (waiting >= 12) throw new LookupError("Many people are looking for papers right now. Try again in a moment.", 503);
  waiting += 1;
  const turn = queue.then(async () => {
    const res = await get(`${API}?query.bibliographic=${encodeURIComponent(words.join(" "))}&rows=20${mailto()}`);
    const data = (await res?.json().catch(() => null)) as { message?: { items?: Work[] } } | null;
    const papers = choosePapers(data?.message?.items ?? [], words);
    if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
    cache.set(key, papers);
    return papers;
  });
  const done = () => { waiting -= 1; };
  queue = turn.then(done, done);
  return turn;
}

/**
 * The last check before a suggestion enters someone's library: the DOI gives
 * the same paper that was shown, and no notice has withdrawn it.
 */
export async function checkedBibtex(doi: string, title: string): Promise<string> {
  const bibtex = await bibtexForDoi(doi);
  if (!bibtex) throw new LookupError("This paper's record could not be found, so it was not added.", 404);
  const shown = new Set(keyWords(title));
  const found = new Set(keyWords(bibField(bibtex, "title")));
  if (![...shown].length || [...shown].filter((w) => found.has(w)).length < shown.size * 0.6) {
    throw new LookupError("The paper's record did not match the suggestion, so it was not added.", 409);
  }
  const res = await get(`${API}?filter=${encodeURIComponent(`updates:${doi}`)}&rows=20${mailto()}`);
  const notices = ((await res?.json().catch(() => null)) as { message?: { items?: { "update-to"?: { DOI?: string; type?: string }[] }[] } } | null)?.message?.items;
  if (!notices) throw new LookupError("Could not check whether this paper was withdrawn. Try again in a moment.", 502);
  if (notices.some((n) => n["update-to"]?.some((u) => u.DOI?.toLowerCase() === doi.toLowerCase() && WITHDRAWN.test(u.type ?? "")))) {
    throw new LookupError("This paper has been retracted or questioned by its publisher, so it was not added.", 409);
  }
  return bibtex;
}
