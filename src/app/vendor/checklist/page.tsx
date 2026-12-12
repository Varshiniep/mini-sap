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

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
  const [template, late] = await Promise.all([
    prisma.checklist_template.findFirst({ where: { is_active: true, template_code: "DAILY_CHECKLIST" }, include: { checklist_parameter: { orderBy: { sequence_no: "asc" } } } }),
    lateness(s.vendorId!, "CHECKLIST", date),
  ]);
  if (!template) return <PageHeader title="Daily 15-Parameter Checklist" subtitle="No active checklist template is loaded." />;
  const params = template.checklist_parameter;
  const categories = [...new Set(params.map((p) => p.category ?? "Other"))];
  // Remarks appear only when it is past 10:00 and today's checklist has not been sent.
  const showRemarks = late.late;
  const heads = ["#", "Parameter", "Factor / norm", "Response", ...(showRemarks ? ["Remarks (required)"] : [])];

  return (
    <div className="space-y-4">
      <PageHeader title="Daily 15-Parameter Checklist" subtitle={`${template.template_name ?? "Vendor Daily Confirmation Points"} · ${fmtDate(date)}`} />
      <SubmitForm action={submitChecklist} late={false} submitLabel="Submit checklist">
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
                    {showRemarks && (
                      <td className="px-3 py-2"><input name={`r.${p.checklist_parameter_id}`} required maxLength={1000} aria-label={`Remarks ${p.parameter_code}`}
                        className="w-52 rounded border border-red-300 px-2 py-1 text-sm placeholder:text-red-300" placeholder="Remark" /></td>
                    )}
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
