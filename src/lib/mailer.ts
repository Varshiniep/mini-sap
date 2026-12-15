import "server-only";

// Vendor e-mails go through Brevo's transactional e-mail API (free tier: 300 e-mails a day).
// https://developers.brevo.com/reference/send-transac-email
// Settings (.env): BREVO_API_KEY, MAIL_FROM_EMAIL (a sender verified in Brevo), MAIL_FROM_NAME.
// MAIL_MODE=log prints the e-mail instead of sending it (for local testing without a key).

export type Mail = { to: string; toName?: string | null; subject: string; text: string; html: string };
export type MailResult = { ok: true; id: string | null } | { ok: false; error: string };

export function mailConfigured() {
  return process.env.MAIL_MODE === "log" || Boolean(process.env.BREVO_API_KEY && process.env.MAIL_FROM_EMAIL);
}

export async function sendMail(m: Mail): Promise<MailResult> {
  if (process.env.MAIL_MODE === "log") {
    console.log(`[mail:log] to=${m.to} subject=${JSON.stringify(m.subject)}`);
    return { ok: true, id: "logged" };
  }
  const key = process.env.BREVO_API_KEY;
  const from = process.env.MAIL_FROM_EMAIL;
  if (!key || !from) return { ok: false, error: "E-mail is not configured (BREVO_API_KEY / MAIL_FROM_EMAIL)" };
  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: from, name: process.env.MAIL_FROM_NAME && !/sap/i.test(process.env.MAIL_FROM_NAME) ? process.env.MAIL_FROM_NAME : "Vyantra" },
        to: [{ email: m.to, ...(m.toName ? { name: m.toName } : {}) }],
        subject: m.subject,
        htmlContent: m.html,
        textContent: m.text,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { ok: false, error: `Brevo ${res.status}: ${(await res.text()).slice(0, 300)}` };
    const body = (await res.json().catch(() => ({}))) as { messageId?: string };
    return { ok: true, id: body.messageId ?? null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
