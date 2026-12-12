import { requireRole } from "@/lib/dal";
import { getAllSettings } from "@/lib/settings";
import { prisma } from "@/lib/db";
import { DataTable, PageHeader, Badge, Card, Note } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";

export default async function Page() {
  await requireRole("ADMIN");
  const [settings, rules, policy, template] = await Promise.all([
    getAllSettings(),
    prisma.calculation_rule_version.findMany({ orderBy: { rule_code: "asc" } }),
    prisma.escalation_policy.findFirst({ where: { effective_to: null }, orderBy: { effective_from: "desc" } }),
    prisma.checklist_template.findFirst({ where: { is_active: true }, include: { checklist_parameter: true } }),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title="System Settings" subtitle="Read-only in this build. Editing with change history arrives in phase 9." />
      <Card title="Items waiting for HMIL approval">
        <div className="space-y-2">
          <Note>Rolling-plan T01 slot start time: {settings.find((s) => s.setting_key === "rolling_plan.t01_start_time")?.setting_value === null ? "not configured (slot times are not shown until it is set)" : "configured"}.</Note>
          <Note>Daily checklist template v{template?.version_no}: {template?.approval_status} · {template?.checklist_parameter.length} parameters loaded, {template?.escalation_parameter_count} count toward escalation. The approved wording is still pending.</Note>
          {rules.filter((r) => r.approval_status !== "APPROVED").map((r) => (
            <Note key={r.rule_version_id}>Calculation rule {r.rule_code} v{r.version_no}: {r.approval_status.replaceAll("_", " ").toLowerCase()}.</Note>
          ))}
        </div>
      </Card>
      <Card title="Application settings">
        <DataTable rows={settings} rowKey={(s) => s.setting_id} columns={[
          { key: "c", header: "Category", cell: (s) => s.category },
          { key: "k", header: "Key", cell: (s) => <span className="font-mono text-xs">{s.setting_key}</span> },
          { key: "v", header: "Value", cell: (s) => s.setting_value === null ? <Badge tone="yellow">not set</Badge> : <span className="font-mono text-xs">{JSON.stringify(s.setting_value)}</span> },
          { key: "d", header: "Description", cell: (s) => <span className="whitespace-normal">{s.description}</span> },
          { key: "u", header: "Updated", cell: (s) => fmtDateTime(s.updated_at) },
        ]} />
      </Card>
      {policy && (
        <Card title={`Daily update escalation policy · ${policy.policy_code} (${policy.approval_status.replaceAll("_", " ").toLowerCase()})`}>
          <dl className="grid gap-4 sm:grid-cols-4">
            {([["Due", policy.due_time], ["Stage 1 alert", policy.stage1_time], ["Grace ends", policy.grace_end_time], ["Stage 2 escalation", policy.stage2_time]] as const).map(([label, t]) => (
              <div key={label}>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
                <dd className="text-sm text-slate-900">{t.toISOString().slice(11, 16)} {policy.business_timezone === "Asia/Kolkata" ? "IST" : policy.business_timezone}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}
    </div>
  );
}
