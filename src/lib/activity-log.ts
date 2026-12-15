import { prisma } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";

/**
 * Admin activity log: one time-ordered list of everything that happened in the portals,
 * read from the tables that already record it (nothing new is written):
 *   security.login_history        logins and failed logins
 *   security.audit_log            logouts, admin changes, plan uploads, MRP / Chief actions (append-only)
 *   vendor_ops.vendor_submission  every vendor daily update (checklist, FG stock, coverage, L2, KD ...)
 *   compliance.notification       portal alerts (10:01 / 10:31, plan revision, follow-up ...)
 *   compliance.escalation_recipient  10:01 / 10:31 e-mails and their delivery status
 */

export const CATEGORIES = {
  LOGIN: "Login & access",
  SUBMISSION: "Vendor update",
  PLAN: "Production plan",
  ACTION: "MRP / Chief action",
  ADMIN: "Admin change",
  ALERT: "Portal alert",
  EMAIL: "E-mail",
} as const;
export type Category = keyof typeof CATEGORIES;
export const CATEGORY_TONE: Record<Category, string> = {
  LOGIN: "blue", SUBMISSION: "green", PLAN: "yellow", ACTION: "grey", ADMIN: "grey", ALERT: "orange", EMAIL: "red",
};
export const ROLES = ["VENDOR", "MRP", "CHIEF_MRP", "ADMIN", "PLANNING", "SYSTEM"] as const;
export const RESULTS = ["OK", "FAILED", "LATE"] as const;

export type ActivityFilter = {
  from: string; // yyyy-mm-dd (IST)
  to: string;
  category?: string;
  role?: string;
  user?: string; // login id, partial match
  result?: string;
  q?: string; // free text over action, target and details
};

export type ActivityRow = {
  at: Date;
  category: Category;
  action: string;
  actor: string | null;
  actor_name: string | null;
  role: string | null;
  target: string | null;
  details: string | null;
  result: string;
  ip: string | null;
  source: string;
};

export type ActivitySummary = { category: Category; result: string; n: number };

function events(f: ActivityFilter) {
  const t0 = `${f.from}T00:00:00+05:30`;
  const t1 = `${f.to}T23:59:59.999+05:30`;
  return Prisma.sql`
    WITH ur AS (
      SELECT ur.user_id, min(r.role_code) AS role_code
      FROM security.user_role ur JOIN security.role r ON r.role_id = ur.role_id
      WHERE ur.effective_to IS NULL OR ur.effective_to >= CURRENT_DATE
      GROUP BY 1),
    ev AS (
      -- logins
      SELECT h.attempted_at AS at, 'LOGIN'::text AS category,
             CASE WHEN h.is_success THEN 'LOGIN' ELSE 'LOGIN_FAILED' END AS action,
             coalesce(u.login_id, h.login_id_entered)::text AS actor, u.full_name::text AS actor_name,
             coalesce(ur.role_code, CASE WHEN u.vendor_id IS NOT NULL THEN 'VENDOR' END)::text AS role,
             NULL::text AS target,
             CASE WHEN h.is_success THEN 'Signed in' ELSE 'Sign-in refused: ' || coalesce(h.failure_reason, 'unknown') END AS details,
             CASE WHEN h.is_success THEN 'OK' ELSE 'FAILED' END AS result,
             host(h.ip_address) AS ip, 'security.login_history'::text AS source
      FROM security.login_history h
      LEFT JOIN security.app_user u ON u.user_id = h.user_id
      LEFT JOIN ur ON ur.user_id = h.user_id
      WHERE h.attempted_at BETWEEN ${t0}::timestamptz AND ${t1}::timestamptz
      UNION ALL
      -- audit log (vendor submissions come from vendor_submission below, so their SUBMIT rows are skipped here)
      SELECT a.occurred_at,
             CASE
               WHEN a.action IN ('LOGOUT','ACCOUNT_LOCKED','CHANGE_PASSWORD','ACCESS_DENIED') THEN 'LOGIN'
               WHEN a.action LIKE 'PLAN%' OR a.action IN ('PUBLISH','IMPORT') THEN 'PLAN'
               WHEN a.action = 'CHECKLIST_TIMER' THEN 'EMAIL'
               WHEN a.portal_code = 'ADMIN' OR a.user_role = 'ADMIN' THEN 'ADMIN'
               WHEN a.portal_code = 'VENDOR' OR a.user_role = 'VENDOR' THEN 'SUBMISSION'
               ELSE 'ACTION' END,
             a.action::text, u.login_id::text, u.full_name::text,
             coalesce(a.user_role, CASE WHEN a.user_id IS NULL THEN 'SYSTEM' END)::text,
             concat_ws('.', a.entity_schema, a.entity_table) || CASE WHEN a.entity_id IS NOT NULL THEN ' ' || left(a.entity_id, 8) ELSE '' END,
             coalesce(a.reason, left(a.after_data::text, 300)),
             CASE WHEN a.action IN ('ACCESS_DENIED','ACCOUNT_LOCKED','PLAN_UPLOAD_REFUSED') THEN 'FAILED' ELSE 'OK' END,
             host(a.ip_address), 'security.audit_log'
      FROM security.audit_log a
      LEFT JOIN security.app_user u ON u.user_id = a.user_id
      WHERE a.occurred_at BETWEEN ${t0}::timestamptz AND ${t1}::timestamptz
        AND NOT (a.action = 'SUBMIT' AND a.entity_table = 'vendor_submission')
      UNION ALL
      -- vendor daily updates
      SELECT s.submitted_at, 'SUBMISSION', 'SUBMIT_' || s.module_code, u.login_id::text, u.full_name::text, 'VENDOR',
             v.vendor_code || ' ' || v.vendor_name,
             s.module_code || ' for ' || to_char(s.reporting_date, 'DD Mon YYYY') || ', version ' || s.version_no || ', ' || s.status
               || CASE WHEN s.delay_reason IS NOT NULL THEN ' · delay: ' || s.delay_reason ELSE '' END,
             CASE WHEN s.status = 'REJECTED' THEN 'FAILED' WHEN s.is_late THEN 'LATE' ELSE 'OK' END,
             NULL, 'vendor_ops.vendor_submission'
      FROM vendor_ops.vendor_submission s
      JOIN core.vendor v ON v.vendor_id = s.vendor_id
      LEFT JOIN security.app_user u ON u.user_id = s.submitted_by
      WHERE s.submitted_at BETWEEN ${t0}::timestamptz AND ${t1}::timestamptz AND s.status <> 'DRAFT'
      UNION ALL
      -- portal alerts
      SELECT n.created_at, 'ALERT', n.notification_type::text, NULL, NULL, 'SYSTEM',
             u.login_id || coalesce(' ' || u.full_name, ''),
             n.title || CASE WHEN n.read_at IS NULL THEN ' · not read yet' ELSE ' · read ' || to_char(n.read_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') END, 'OK',
             NULL, 'compliance.notification'
      FROM compliance.notification n
      LEFT JOIN security.app_user u ON u.user_id = n.user_id
      WHERE n.created_at BETWEEN ${t0}::timestamptz AND ${t1}::timestamptz
      UNION ALL
      -- 10:01 / 10:31 e-mails
      SELECT coalesce(r.sent_at, e.triggered_at), 'EMAIL',
             CASE e.stage WHEN 1 THEN 'EMAIL_10_01_ALERT' ELSE 'EMAIL_10_31_ESCALATION' END,
             NULL, NULL, 'SYSTEM',
             coalesce(u.login_id, '') || ' (' || r.recipient_role || ')' || coalesce(' for ' || v.vendor_code, ''),
             coalesce(r.message_subject, 'Checklist stage ' || e.stage) || coalesce(' · ' || r.error_message, ''),
             CASE WHEN r.delivery_status = 'SENT' THEN 'OK' WHEN r.delivery_status = 'FAILED' THEN 'FAILED' ELSE r.delivery_status END,
             NULL, 'compliance.escalation_recipient'
      FROM compliance.escalation_recipient r
      JOIN compliance.escalation_event e ON e.escalation_event_id = r.escalation_event_id
      LEFT JOIN compliance.vendor_daily_compliance d ON d.vendor_daily_compliance_id = e.vendor_daily_compliance_id
      LEFT JOIN core.vendor v ON v.vendor_id = d.vendor_id
      LEFT JOIN security.app_user u ON u.user_id = r.recipient_user_id
      WHERE r.channel = 'EMAIL' AND coalesce(r.sent_at, e.triggered_at) BETWEEN ${t0}::timestamptz AND ${t1}::timestamptz
    ),
    fe AS (
      SELECT * FROM ev
      WHERE (${f.category ?? ""} = '' OR category = ${f.category ?? ""})
        AND (${f.role ?? ""} = '' OR role = ${f.role ?? ""})
        AND (${f.result ?? ""} = '' OR result = ${f.result ?? ""})
        AND (${f.user ?? ""} = '' OR actor ILIKE '%' || ${f.user ?? ""} || '%' OR target ILIKE '%' || ${f.user ?? ""} || '%')
        AND (${f.q ?? ""} = '' OR action ILIKE '%' || ${f.q ?? ""} || '%' OR coalesce(target, '') ILIKE '%' || ${f.q ?? ""} || '%'
             OR coalesce(details, '') ILIKE '%' || ${f.q ?? ""} || '%'))`;
}

/** One page of the activity log (newest first) and the per-category / result counts for the whole filter. */
export async function activityLog(f: ActivityFilter, limit: number, offset = 0) {
  const [rows, summary] = await Promise.all([
    prisma.$queryRaw<ActivityRow[]>`${events(f)}
      SELECT at, category, action, actor, actor_name, role, target, details, result, ip, source
      FROM fe ORDER BY at DESC, category, action LIMIT ${limit} OFFSET ${offset}`,
    prisma.$queryRaw<ActivitySummary[]>`${events(f)}
      SELECT category, result, count(*)::int AS n FROM fe GROUP BY 1, 2`,
  ]);
  const total = summary.reduce((a, s) => a + s.n, 0);
  const by = (c?: Category, r?: string) => summary.filter((s) => (!c || s.category === c) && (!r || s.result === r)).reduce((a, s) => a + s.n, 0);
  return { rows, total, by };
}

/** IST date-time with seconds, for the audit trail. */
export function fmtStamp(d: Date) {
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
}
