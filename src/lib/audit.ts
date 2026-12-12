import "server-only";
import { prisma } from "@/lib/db";

// Append-only write to security.audit_log (the table blocks UPDATE/DELETE).
export async function writeAudit(e: {
  userId?: string | null;
  role?: string | null;
  portal?: string | null;
  module?: string | null;
  action: string;
  entitySchema?: string;
  entityTable?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
}) {
  await prisma.$executeRaw`
    INSERT INTO security.audit_log
      (user_id, user_role, portal_code, module_code, action, entity_schema, entity_table, entity_id, before_data, after_data, reason)
    VALUES (${e.userId ?? null}::uuid, ${e.role ?? null}, ${e.portal ?? null}, ${e.module ?? null}, ${e.action},
            ${e.entitySchema ?? "security"}, ${e.entityTable ?? null}, ${e.entityId ?? null},
            ${e.before === undefined ? null : JSON.stringify(e.before)}::jsonb,
            ${e.after === undefined ? null : JSON.stringify(e.after)}::jsonb, ${e.reason ?? null})`;
}
