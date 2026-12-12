import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { lateness } from "@/lib/submissions";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { normText, type NormRule } from "@/lib/checklist";
import { ChecklistAnswer } from "./answer";
import { submitChecklist } from "./actions";
import { Countdown } from "./countdown";

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
  const [template, late, sent] = await Promise.all([
    prisma.checklist_template.findFirst({ where: { is_active: true, template_code: "DAILY_CHECKLIST" }, include: { checklist_parameter: { orderBy: { sequence_no: "asc" } } } }),
    lateness(s.vendorId!, "CHECKLIST", date),
    prisma.vendor_submission.count({ where: { vendor_id: s.vendorId!, module_code: "CHECKLIST", reporting_date: new Date(date), status: { in: ["SUBMITTED", "VALIDATED"] } } }),
  ]);
  // The countdown shows only before 10:00 while today's checklist has not been sent.
  const showTimer = !sent && !late.late && late.dueAt !== null;
  if (!template) return <PageHeader title="Daily 15-Parameter Checklist" subtitle="No active checklist template is loaded." />;
  const params = template.checklist_parameter;
  const categories = [...new Set(params.map((p) => p.category ?? "Other"))];
  const heads = ["#", "Parameter", "Factor / norm", "Response"];

  return (
    <div className="space-y-4">
      <PageHeader title="Daily 15-Parameter Checklist" subtitle={`${template.template_name ?? "Vendor Daily Confirmation Points"} · ${fmtDate(date)}`} />
      {showTimer && <Countdown dueAt={new Date(late.dueAt!).toISOString()} />}
      {/* One remark box appears only when it is past 10:00 and today's checklist has not been sent. */}
      <SubmitForm action={submitChecklist} late={late.late} reasonLabel="Remarks (required: the checklist is being sent after 10:00)" submitLabel="Submit checklist">
        {categories.map((cat) => (
          <div key={cat} className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">{cat}</div>
            <table className="min-w-full divide-y divide-slate-100 text-sm">
              <thead><tr>
                {heads.map((h) => <th key={h} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {params.filter((p) => (p.category ?? "Other") === cat).map((p) => (
                  <tr key={p.checklist_parameter_id}>
                    <td className="px-3 py-2 font-mono text-xs">{p.sequence_no}</td>
                    <td className="px-3 py-2 font-medium text-slate-800">{p.parameter_name}</td>
                    <td className="px-3 py-2 text-xs text-slate-500"><div>{p.factor_label}</div><div className="text-slate-400">{normText(p.norm_rule as NormRule, p.unit)}</div></td>
                    <td className="px-3 py-2"><ChecklistAnswer id={p.checklist_parameter_id} type={p.response_type} options={p.response_options as string[] | null} norm={p.norm_rule as NormRule} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </SubmitForm>
    </div>
  );
}
