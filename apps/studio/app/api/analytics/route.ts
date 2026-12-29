import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { db, ensureMigrated } from "@/lib/db";

// Analytics is public telemetry, but it must not be an unbounded write path.
// Cap field sizes and throttle per-IP so a scanner can't fill the table.
const checkRateLimit = createRateLimiter(60_000, 120);

function bounded(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

export async function POST(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`analytics:${ip}`)) {
    return NextResponse.json({ ok: false, error: "rate limited" }, { status: 429 });
  }

  try {
    const body = await request.json();
    const { event, path, referrer, tool, detail, durationMs } = body as {
      event: string;
      path?: string;
      referrer?: string;
      tool?: string;
      detail?: string;
      durationMs?: number | string;
    };

    const boundedEvent = bounded(event, 50);
    if (!boundedEvent) return NextResponse.json({ ok: false }, { status: 400 });
    const boundedPath = bounded(path, 500);
    const boundedReferrer = bounded(referrer, 500);
    const boundedTool = bounded(tool, 100);
    // From the session, never from the request: anyone can write a request.
    const userId = (await auth()).userId ?? "guest";
    const boundedDetail = bounded(detail, 2000);
    const durationMsNum = typeof durationMs === "number" ? durationMs : typeof durationMs === "string" ? Number(durationMs) : NaN;
    const boundedDuration = Number.isFinite(durationMsNum) && durationMsNum >= 0 ? Math.round(durationMsNum) : null;

    // Simple Postgres-backed analytics via the shared pool.
    await ensureMigrated();
    const pool = db;

    const ipHash = ip;

    // Count each person once per page and day. A whole class can share one
    // address, so the address alone is not a person.
    if (boundedEvent === "pageview" && ip !== "unknown") {
      const existing = await pool.query(
        `SELECT id FROM wiserfiles_analytics 
         WHERE event = 'pageview' AND ip_hash = $1 AND path = $2 AND user_id = $3
         AND created_at > CURRENT_DATE 
         LIMIT 1`,
        [ipHash, boundedPath, userId]
      );
      if (existing.rows.length > 0) {
        return NextResponse.json({ ok: true, deduped: true });
      }
    }

    // Geo lookup (free, no API key)
    let country = null;
    let city = null;
    if (ip !== "unknown" && !ip.startsWith("127.") && !ip.startsWith("192.168.") && !ip.startsWith("10.")) {
      try {
        const geo = await fetch(`http://ip-api.com/json/${ip}?fields=country,city`, { signal: AbortSignal.timeout(3000) });
        if (geo.ok) {
          const geoData = await geo.json();
          country = geoData.country || null;
          city = geoData.city || null;
        }
      } catch { /* geo lookup is best-effort */ }
    }

    await pool.query(
      `INSERT INTO wiserfiles_analytics (event, path, referrer, tool, user_agent, ip_hash, country, city, user_id, detail, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        boundedEvent,
        boundedPath,
        boundedReferrer,
        boundedTool,
        request.headers.get("user-agent") || null,
        ipHash,
        country,
        city,
        userId,
        boundedDetail,
        boundedDuration,
      ]
    );

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("Analytics error:", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
