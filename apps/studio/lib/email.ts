// Sends email through Resend.
export const emailReady = () => Boolean(process.env.RESEND_API_KEY);

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export type EmailResult = { ok: true } | { ok: false; detail: string; /** Nobody can be sent anything right now, so it is not about this address. */ later?: boolean; /** Because the mail plan's limit is used up. */ quota?: boolean };

export async function sendEmail({ key, ...email }: { to: string; subject: string; html: string; text?: string; headers?: Record<string, string>; /** Sending again with the same key within a day sends nothing. */ key?: string }): Promise<EmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, detail: "RESEND_API_KEY is not configured." };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, ...(key ? { "Idempotency-Key": key } : {}) },
      body: JSON.stringify({ from: process.env.RESEND_FROM_EMAIL || "Studio <invites@spanway.si>", ...email, to: [email.to] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const reason = (await response.text()).slice(0, 500);
      return { ok: false, detail: `Resend ${response.status}: ${reason}`, later: ![400, 404, 409, 413, 422].includes(response.status), quota: response.status === 429 && /quota/i.test(reason) };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Email send failed.", later: true };
  }
}
