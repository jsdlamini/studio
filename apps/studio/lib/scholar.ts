// Looks papers up in the registers that issue DOIs: Crossref for most journals
// and books, DataCite for datasets and theses. Only fixed addresses are used,
// so a pasted DOI can never send the server somewhere else.
import { bibRecords } from "./bib";

const HEADERS = { "User-Agent": "ResearchStudio/1.0" };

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
    if (text && bibRecords(text).length) return text;
  }
  return null;
}
