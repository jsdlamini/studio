import { emailKind, emailsByToken } from "@/lib/reminders";
import { siteUrl } from "@/lib/email-look";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Only POST changes anything: mail filters open every link in an email.
export async function POST(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = params.get("token") ?? "";
  const kind = emailKind(params.get("about"));
  const form = await request.formData().catch(() => null);
  const known = await emailsByToken(token, kind, form?.get("emails") === "on");
  // A mail app's own "Unsubscribe" button wants a plain answer, not a page.
  if (form?.has("List-Unsubscribe")) return new Response(null, { status: known === null ? 404 : 200 });
  return Response.redirect(`${siteUrl()}/reminders?token=${encodeURIComponent(token)}${kind === "comments" ? "&about=comments" : ""}`, 303);
}
