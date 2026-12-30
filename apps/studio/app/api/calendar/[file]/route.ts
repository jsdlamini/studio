import { calendarFile } from "@/lib/reminder-text";
import { calendarFor } from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The calendar a person follows from Google, Apple or Outlook. Those can't sign
// in, so the long secret in the address is the key.
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const token = /^([\w-]{32})\.ics$/.exec((await params).file)?.[1];
  const events = token ? await calendarFor(token) : null;
  if (!events) return new Response("This calendar link no longer works.", { status: 404 });
  return new Response(calendarFile(events), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="studio.ics"', "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" },
  });
}
