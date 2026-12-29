import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { cleanDoi } from "@/lib/bib";
import { bibtexForDoi, checkedBibtex, LookupError } from "@/lib/scholar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 20);

// The BibTeX record of one DOI. Guests can write papers too, so no sign-in.
export async function GET(request: Request) {
  const { userId } = await auth();
  const who = userId || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  if (!checkRateLimit(`citation:${who}`)) return Response.json({ error: "Too many lookups. Wait a minute and try again." }, { status: 429 });

  const params = new URL(request.url).searchParams;
  const doi = cleanDoi((params.get("doi") ?? "").slice(0, 500));
  // A suggested paper comes with the title that was shown, and is checked again.
  const title = params.get("suggested")?.slice(0, 500);
  if (!doi) return Response.json({ error: "That doesn't look like a DOI. A DOI starts with 10, like 10.1000/182." }, { status: 400 });
  try {
    const bibtex = title ? await checkedBibtex(doi, title) : await bibtexForDoi(doi);
    if (!bibtex) return Response.json({ error: `No paper is registered with the DOI ${doi}. Check it for typing mistakes.` }, { status: 404 });
    return Response.json({ bibtex });
  } catch (error) {
    const known = error instanceof LookupError;
    return Response.json({ error: known ? error.message : "Citation lookup failed." }, { status: known ? error.status : 500 });
  }
}
