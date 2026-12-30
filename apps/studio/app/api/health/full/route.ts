// Unlike /api/health, this also asks the database, so it shows a site that is
// up but cannot work. The container healthcheck stays on /api/health: a restart
// of the app does not mend a database.
import { checkSite } from "@/lib/site-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEEP_MS = 10_000;
let last: { at: number; result: ReturnType<typeof checkSite> } | null = null;

export async function GET() {
  // Anyone can call this, so many calls share one question to the database.
  if (!last || Date.now() - last.at > KEEP_MS) last = { at: Date.now(), result: checkSite() };
  const result = await last.result;
  return Response.json(result, { status: result.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
