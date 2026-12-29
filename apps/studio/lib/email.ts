// Sends email through Resend.
export const emailReady = () => Boolean(process.env.RESEND_API_KEY);

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export type EmailResult = { ok: true } | { ok: false; detail: string };

export async function sendEmail(email: { to: string; subject: string; html: string; text?: string }): Promise<EmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, detail: "RESEND_API_KEY is not configured." };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from: process.env.RESEND_FROM_EMAIL || "Studio <invites@spanway.si>", ...email, to: [email.to] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return { ok: false, detail: `Resend ${response.status}: ${(await response.text()).slice(0, 500)}` };
    return { ok: true };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Email send failed." };
  }
}
