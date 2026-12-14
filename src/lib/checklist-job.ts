import "server-only";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { writeAudit } from "@/lib/audit";
import { mailConfigured, sendMail } from "@/lib/mailer";
import { checklistAsOf } from "@/lib/checklist-clock";

/**
 * The checklist timer (10:01 and 10:31 IST).
 *
 * 1. compliance.fn_run_compliance_check(today, now()) evaluates every active vendor.
 *    The database decides what is due: at 10:01 it creates Stage 1 for vendors whose
 *    checklist is missing (vendor e-mail + assigned-MRP portal alert); at 10:31 it creates
 *    Stage 2 (vendor e-mail + MRP and Chief MRP portal alerts). It is idempotent, so a
 *    second run at the same minute changes nothing, and a vendor who submits in the grace
 *    period never gets Stage 2. Portal alerts are written by the database itself.
 * 2. Vendor e-mails are queued as PENDING rows in compliance.escalation_recipient. This job
 *    sends today's PENDING (and earlier FAILED) e-mails through Brevo and marks each row
 *    SENT or FAILED.
 */
export async function runChecklistJob(opts: { date?: string } = {}) {
  const date = opts.date ?? businessToday();
  // Normally now(); in demo mode today 11:15 IST, so the 10:01 and 10:31 steps happen at once.
  const asOf = date === businessToday() ? await checklistAsOf(date) : new Date();
  return prisma.$transaction(async (tx) => {
    // One run at a time (the in-process timer and an external scheduler may overlap).
    const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('minisap.checklist-job')) AS locked`;
    if (!locked) return { date, skipped: "another run is in progress" as const };

    const [{ n }] = await tx.$queryRaw<{ n: number }[]>`SELECT compliance.fn_run_compliance_check(${date}::date, ${asOf}::timestamptz) AS n`;

    const queue = await tx.$queryRaw<{
      escalation_recipient_id: string; recipient_email: string | null; message_subject: string | null; stage: number;
      resolved_at: Date | null; vendor_code: string; vendor_name: string; contact_person: string | null; reporting_date: Date;
    }[]>`
      SELECT r.escalation_recipient_id, r.recipient_email, r.message_subject, e.stage, e.resolved_at,
             v.vendor_code, v.vendor_name, v.contact_person, d.reporting_date
      FROM compliance.escalation_recipient r
      JOIN compliance.escalation_event e ON e.escalation_event_id = r.escalation_event_id
      JOIN compliance.vendor_daily_compliance d ON d.vendor_daily_compliance_id = e.vendor_daily_compliance_id
      JOIN core.vendor v ON v.vendor_id = d.vendor_id
      WHERE r.channel = 'EMAIL' AND d.reporting_date = ${date}::date
        -- retry real send failures; "Not sent: ..." rows were skipped on purpose and stay as they are
        AND (r.delivery_status = 'PENDING' OR (r.delivery_status = 'FAILED' AND r.error_message NOT LIKE 'Not sent:%'))
      ORDER BY e.stage, v.vendor_code
      FOR UPDATE OF r SKIP LOCKED`;

    let sent = 0, failed = 0, skipped = 0;
    const configured = mailConfigured();
    for (const q of queue) {
      let status: "SENT" | "FAILED", error: string | null = null;
      if (q.resolved_at) {
        // The vendor submitted before this e-mail went out (e.g. the server was down at 10:01).
        status = "FAILED"; error = "Not sent: the vendor had already submitted the checklist"; skipped++;
      } else if (!q.recipient_email) {
        status = "FAILED"; error = "Not sent: the vendor user has no e-mail address"; failed++;
      } else if (!configured) {
        continue; // leave PENDING until e-mail is configured
      } else {
        const mail = vendorChecklistMail({ ...q, recipient_email: q.recipient_email });
        const r = await sendMail(mail);
        if (r.ok) { status = "SENT"; sent++; } else { status = "FAILED"; error = r.error.slice(0, 500); failed++; }
      }
      await tx.$executeRaw`
        UPDATE compliance.escalation_recipient
           SET delivery_status = ${status}, sent_at = CASE WHEN ${status} = 'SENT' THEN now() END, error_message = ${error}
         WHERE escalation_recipient_id = ${q.escalation_recipient_id}::uuid`;
    }
    const pending = configured ? 0 : queue.filter((q) => !q.resolved_at && q.recipient_email).length;
    const result = { date, evaluated: n, sent, failed, skipped, pending, mailConfigured: configured };
    if (queue.length) {
      await writeAudit({ role: "SYSTEM", portal: "SYSTEM", module: "CHECKLIST", action: "CHECKLIST_TIMER", entitySchema: "compliance", entityTable: "escalation_recipient", after: result });
    }
    return result;
  }, { timeout: 300_000, maxWait: 10_000 });
}

function vendorChecklistMail(q: { recipient_email: string; message_subject: string | null; stage: number; vendor_code: string; vendor_name: string; contact_person: string | null; reporting_date: Date }) {
  const day = q.reporting_date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  const link = process.env.APP_URL ? `${process.env.APP_URL.replace(/\/$/, "")}/vendor/checklist` : null;
  const hello = `Dear ${q.contact_person || q.vendor_name},`;
  const lines = q.stage === 1
    ? [
        hello,
        `The daily 15-point checklist for ${day} was due at 10:00 IST and has not been received from ${q.vendor_code} (${q.vendor_name}).`,
        "Please complete all 15 points and submit them in the Vendor Portal now. The grace period ends at 10:30 IST.",
        "A submission after 10:00 needs a delay remark. Your MRP has been alerted.",
      ]
    : [
        hello,
        `IMMEDIATE ACTION REQUIRED. The daily 15-point checklist for ${day} from ${q.vendor_code} (${q.vendor_name}) is still not submitted after the 10:30 grace period.`,
        "Your MRP and the Chief MRP have been alerted. Submit the checklist now in the Vendor Portal, with a delay remark.",
      ];
  if (link) lines.push(`Open the checklist: ${link}`);
  lines.push("This is an automatic message from HMIL Mini-SAP.");
  const subject = q.message_subject ?? (q.stage === 1 ? `Daily checklist for ${day} not received - please complete and submit` : `IMMEDIATE ACTION REQUIRED: daily checklist for ${day} still not submitted`);
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const html = lines.map((l) => (link && l.endsWith(link) ? `<p><a href="${esc(link)}">Open the checklist</a></p>` : `<p>${q.stage === 2 && l.startsWith("IMMEDIATE") ? `<strong style="color:#b91c1c">${esc(l)}</strong>` : esc(l)}</p>`)).join("");
  return { to: q.recipient_email, toName: q.contact_person, subject, text: lines.join("\n\n"), html };
}
