import { latexUsers, type LatexUser } from "@/lib/admin-analytics";
import { requireDashboardAccess } from "@/lib/dashboard-access";
import { emailHtml } from "@/lib/admin-email";
import { sendEmail } from "@/lib/email";
import { siteUrl } from "@/lib/email-look";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

/** Who an email goes to: everyone, or people whose project has never made a PDF. */
const AUDIENCES = {
  all: () => true,
  "no-pdf": (u: LatexUser) => u.projects > 0 && u.compiles === 0,
};
const isAudience = (x: unknown): x is keyof typeof AUDIENCES => typeof x === "string" && Object.hasOwn(AUDIENCES, x);

/** How many people each choice reaches, so the page can say so before sending. */
export async function GET() {
  const access = await requireDashboardAccess();
  if (access.error) return jsonError(access.error, access.status);
  const users = (await latexUsers()).filter((u) => u.email);
  return Response.json({ all: users.length, "no-pdf": users.filter(AUDIENCES["no-pdf"]).length });
}

export async function POST(request: Request) {
  const access = await requireDashboardAccess();
  if (access.error) return jsonError(access.error, access.status);

  const body = (await request.json().catch(() => null)) as { audience?: string; userId?: string; subject?: string; body?: string } | null;
  const subject = String(body?.subject ?? "").trim();
  const message = String(body?.body ?? "").trim();
  if (!subject) return jsonError("Subject is required.", 400);
  if (!message) return jsonError("Message body is required.", 400);
  // Nobody is emailed unless the request says exactly who.
  const { userId, audience } = body ?? {};
  if (!userId && !isAudience(audience)) return jsonError("Choose who the email goes to.", 400);

  const targets = (await latexUsers()).filter((u) => u.email && (userId ? u.user_id === userId : isAudience(audience) && AUDIENCES[audience](u)));
  if (!targets.length) return jsonError("There is nobody with an email address to send this to.", 400);

  const action = { url: `${siteUrl()}/research-studio`, label: "Open Studio" };
  const html = emailHtml({ subject, body: message }, action);
  const text = `${message}\n\n${action.label}: ${action.url}`;
  const failed: string[] = [];
  for (const u of targets) {
    const result = await sendEmail({ to: u.email, subject, html, text });
    if (!result.ok) {
      failed.push(u.email);
      console.error("[admin-email-users]", result.detail);
    }
  }
  return Response.json({ sent: targets.length - failed.length, failed });
}
