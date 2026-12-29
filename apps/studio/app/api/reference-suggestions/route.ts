import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { LookupError, suggestPapers } from "@/lib/scholar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 15);

// Published papers about a few key words. The browser sends only those words,
// never the sentence. No AI is involved: every paper is a Crossref record.
export async function GET(request: Request) {
  const { userId } = await auth();
  const who = userId || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  if (!checkRateLimit(`references:${who}`)) return Response.json({ error: "Too many searches. Wait a minute and try again." }, { status: 429 });
  try {
    return Response.json({ papers: await suggestPapers((new URL(request.url).searchParams.get("q") ?? "").slice(0, 300)) });
  } catch (error) {
    const known = error instanceof LookupError;
    return Response.json({ error: known ? error.message : "The search failed." }, { status: known ? error.status : 500 });
  }
}
