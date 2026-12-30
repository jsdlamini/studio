import { emailHtml, isLook, personal } from "@/lib/admin-email";
import { requireDashboardAccess } from "@/lib/dashboard-access";
import { ensureMigrated } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { forgetEmail, frequentUsers, noteEmail } from "@/lib/frequent-users";
import { getEmailsForUsers } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const jsonError = (error: string, status: number) => Response.json({ error }, { status });

export async function GET(request: Request) {
  const access = await requireDashboardAccess();
  if (access.error !== null) return jsonError(access.error, access.status);
  const params = new URL(request.url).searchParams;
  const days = Number(params.get("days"));
  try {
    return Response.json({ me: access.email, users: await frequentUsers([30, 90, 365].includes(days) ? days : 90, params.get("students") !== "0") });
  } catch (error) {
    console.error("[admin-email-frequent]", error);
    return jsonError("The list of people could not be loaded.", 500);
  }
}

/** Sends one email to one person. The page calls this for each person in turn,
 *  so it always knows who has had theirs. With `test`, the same email goes to
 *  the admin who asked, and to nobody else. */
export async function POST(request: Request) {
  const access = await requireDashboardAccess();
  if (access.error !== null) return jsonError(access.error, access.status);

  const input = (await request.json().catch(() => null)) as { userId?: unknown; subject?: unknown; body?: unknown; look?: unknown; test?: unknown } | null;
  const userId = typeof input?.userId === "string" ? input.userId : "";
  if (!userId) return jsonError("Choose who the email goes to.", 400);
  const person = (await getEmailsForUsers([userId])).get(userId);
  if (!person?.email) return jsonError("This person's email address could not be found.", 404);

  const message = personal({ subject: String(input?.subject ?? "").slice(0, 200), body: String(input?.body ?? "").slice(0, 20_000), look: isLook(input?.look) ? input.look : "everyday" }, person.name);
  if (!message.subject) return jsonError("Subject is required.", 400);
  if (!message.body) return jsonError("Message is required.", 400);
  const email = { subject: message.subject, html: emailHtml(message), text: message.body };

  if (input?.test === true) {
    if (!access.email) return jsonError("Your own account has no confirmed email address.", 400);
    const result = await sendEmail({ ...email, to: access.email });
    return result.ok ? Response.json({ sentTo: access.email }) : jsonError(result.detail, 502);
  }

  await ensureMigrated();
  const note = await noteEmail(userId, message.subject, access.userId);
  if (!note) return Response.json({ already: true });
  const result = await sendEmail({ ...email, to: person.email });
  if (result.ok) return Response.json({ sent: true });
  await forgetEmail(note);
  console.error("[admin-email-frequent]", result.detail);
  return jsonError(result.detail, 502);
}
