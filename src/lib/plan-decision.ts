import "server-only";
import { prisma } from "@/lib/db";

export type PlanDecision = { feasible: boolean; remark: string | null; at: Date; by: string | null };

/** The Chief MRP's latest decision on a plan change (kept in the audit log): feasible or not, with a remark. */
export async function latestPlanDecision(changeId: string): Promise<PlanDecision | null> {
  const [r] = await prisma.$queryRaw<{ after_data: { feasible?: boolean; remark?: string | null } | null; occurred_at: Date; name: string | null }[]>`
    SELECT a.after_data, a.occurred_at, u.full_name AS name
    FROM security.audit_log a LEFT JOIN security.app_user u ON u.user_id = a.user_id
    WHERE a.action = 'PLAN_CHANGE_DECISION' AND a.entity_table = 'plan_change_request' AND a.entity_id = ${changeId}
    ORDER BY a.occurred_at DESC LIMIT 1`;
  if (!r || !r.after_data) return null;
  return { feasible: r.after_data.feasible === true, remark: r.after_data.remark ?? null, at: r.occurred_at, by: r.name };
}
