import { requireRole } from "@/lib/dal";
import { getAllSettings } from "@/lib/settings";
import { prisma } from "@/lib/db";
import { DataTable, PageHeader, Badge, Card, Note } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { updateSetting } from "../actions";
import { Flash } from "../form-bits";

export default async function Page({ searchParams }: PageProps<"/admin/settings">) {
  await requireRole("ADMIN");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const [settings, rules, policy, template, history] = await Promise.all([
    getAllSettings(),
    prisma.calculation_rule_version.findMany({ orderBy: { rule_code: "asc" } }),
    prisma.escalation_policy.findFirst({ where: { effective_to: null }, orderBy: { effective_from: "desc" } }),
    prisma.checklist_template.findFirst({ where: { is_active: true }, include: { checklist_parameter: true } }),
    prisma.system_setting_history.findMany({ orderBy: { changed_at: "desc" }, take: 15, include: { system_setting: { select: { setting_key: true } }, app_user: { select: { login_id: true } } } }),
  ]);
  const show = (v: unknown) => v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return (
    <div className="space-y-6">
      <PageHeader title="System Settings" subtitle="Change a value, give the reason and save. Every change is kept in the change history and the audit log." />
      <Flash sp={sp} />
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
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-3 py-2">Category</th><th className="px-3 py-2">Key</th><th className="px-3 py-2">Description</th><th className="px-3 py-2">Value · reason</th><th className="px-3 py-2">Updated</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {settings.map((st) => (
                <tr key={st.setting_id} data-setting={st.setting_key} className="align-top">
                  <td className="px-3 py-2 text-slate-600">{st.category}</td>
                  <td className="px-3 py-2 font-mono text-xs">{st.setting_key}</td>
                  <td className="max-w-xs px-3 py-2 whitespace-normal text-slate-600">{st.description}</td>
                  <td className="px-3 py-2">
                    {st.setting_key === "schema.version" ? <span className="font-mono text-xs">{show(st.setting_value)}</span> : (
                      <form action={updateSetting} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="key" value={st.setting_key} />
                        <input name="value" defaultValue={show(st.setting_value)} placeholder={st.setting_value === null ? "not set" : ""} aria-label={`Value of ${st.setting_key}`}
                          className={`rounded border border-slate-300 px-2 py-1 font-mono text-xs ${typeof st.setting_value === "object" && st.setting_value !== null ? "w-72" : typeof st.setting_value === "string" ? "w-44" : "w-28"}`} />
                        <input name="reason" required maxLength={300} placeholder="Reason" aria-label={`Reason for ${st.setting_key}`} className="w-40 rounded border border-slate-300 px-2 py-1 text-xs" />
                        <button className="rounded bg-brand-600 px-2 py-1 text-xs font-medium text-white hover:bg-brand-700">Save</button>
                        {st.setting_value === null && <Badge tone="yellow">not set</Badge>}
                      </form>
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-xs text-slate-500">{fmtDateTime(st.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500">Numbers, true/false and times (HH:MM) are typed plainly; list and object values are JSON. The schema version is maintained by the database scripts.</p>
      </Card>
      <Card title="Change history">
        <DataTable rows={history} rowKey={(h) => h.setting_history_id} empty="No settings changed yet." columns={[
          { key: "t", header: "Time", cell: (h) => fmtDateTime(h.changed_at) },
          { key: "k", header: "Key", cell: (h) => <span className="font-mono text-xs">{h.system_setting.setting_key}</span> },
          { key: "o", header: "Old", cell: (h) => <span className="font-mono text-xs">{show(h.old_value)}</span> },
          { key: "n", header: "New", cell: (h) => <span className="font-mono text-xs">{show(h.new_value)}</span> },
          { key: "b", header: "By", cell: (h) => h.app_user?.login_id ?? "" },
          { key: "r", header: "Reason", cell: (h) => <span className="whitespace-normal">{h.reason}</span> },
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
