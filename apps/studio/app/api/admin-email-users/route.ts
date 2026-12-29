import { latexUsers, type LatexUser } from "@/lib/admin-analytics";
import { requireDashboardAccess } from "@/lib/dashboard-access";
import { escapeHtml, sendEmail } from "@/lib/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const APP_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://studio.spanway.si";
const STUDIO_URL = `${APP_URL}/research-studio`;

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

function shell(title: string, bodyHtml: string, ctaLabel: string): string {
  return `
  <div style="margin:0; padding:24px; background:#f1f5f9; font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; color:#0f172a;">
    <div style="max-width:600px; margin:0 auto; background:#ffffff; border-radius:16px; overflow:hidden; box-shadow:0 10px 40px rgba(15,23,42,.10);">
      <div style="background:linear-gradient(120deg,#10b981 0%,#0ea5e9 100%); padding:26px 32px;">
        <div style="font-size:12px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:rgba(255,255,255,.85);">Research Studio</div>
        ${title ? `<div style="font-size:21px; font-weight:800; color:#ffffff; margin-top:4px; line-height:1.3;">${title}</div>` : ""}
      </div>
      <div style="padding:28px 32px; font-size:15px; line-height:1.65;">
        ${bodyHtml}
        <div style="text-align:center; margin:28px 0 8px;">
          <a href="${STUDIO_URL}" style="display:inline-block; background:#10b981; color:#ffffff; padding:13px 28px; border-radius:10px; font-weight:700; text-decoration:none; box-shadow:0 4px 16px rgba(16,185,129,.35);">${ctaLabel}</a>
        </div>
      </div>
      <div style="padding:18px 32px; background:#f8fafc; border-top:1px solid #e2e8f0; color:#94a3b8; font-size:12px;">
        Research Studio &middot; studio.spanway.si
      </div>
    </div>
  </div>`;
}

function customHtml(body: string): string {
  const withLinks = escapeHtml(body).replace(
    /https?:\/\/(?:(?!&#(?:34|39|60|62);)\S)+/g,
    '<a href="$&" style="color:#0ea5e9;font-weight:600;">$&</a>'
  );
  const paragraphs = withLinks
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;">${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
  return shell("", paragraphs, "Open Research Studio");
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

  const html = customHtml(message);
  const failed: string[] = [];
  for (const u of targets) {
    const result = await sendEmail({ to: u.email, subject, html });
    if (!result.ok) {
      failed.push(u.email);
      console.error("[admin-email-users]", result.detail);
    }
  }
  return Response.json({ sent: targets.length - failed.length, failed });
}
