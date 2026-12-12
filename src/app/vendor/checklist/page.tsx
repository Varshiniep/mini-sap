import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { lateness } from "@/lib/submissions";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note, Badge, Card } from "@/components/ui";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { submitChecklist } from "./actions";

const TYPE_HINT: Record<string, string> = {
  YES_NO: "Yes / No", CHECKBOX_ISSUE: "Issue / No issue", NUMBER: "Number", PERCENTAGE: "Percentage (0–100)", SELECT: "Select", DATE: "Date", TEXT: "Text",
};

function Answer({ id, type, options }: { id: string; type: string; options: string[] | null }) {
  const name = `p.${id}`;
  const cls = "rounded border border-slate-300 px-2 py-1 text-sm";
  if (type === "YES_NO" || type === "CHECKBOX_ISSUE") {
    const [t, f] = type === "YES_NO" ? ["Yes", "No"] : ["Issue", "No issue"];
    return (
      <div className="flex gap-4 text-sm">
        <label className="flex items-center gap-1"><input type="radio" name={name} value="true" /> {t}</label>
        <label className="flex items-center gap-1"><input type="radio" name={name} value="false" /> {f}</label>
      </div>
    );
  }
  if (type === "NUMBER" || type === "PERCENTAGE") return <input name={name} inputMode="decimal" className={`${cls} w-28 text-right`} />;
  if (type === "DATE") return <input type="date" name={name} className={cls} />;
  if (type === "SELECT") return (
    <select name={name} defaultValue="" className={cls}><option value="">—</option>{(options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
  );
  return <input name={name} maxLength={1000} className={`${cls} w-64`} />;
}

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
  const [template, late, today] = await Promise.all([
    prisma.checklist_template.findFirst({ where: { is_active: true, template_code: "DAILY_CHECKLIST" }, include: { checklist_parameter: { orderBy: { sequence_no: "asc" } } } }),
    lateness(s.vendorId!, "CHECKLIST", date),
    prisma.vendor_submission.findMany({ where: { vendor_id: s.vendorId!, module_code: "CHECKLIST", reporting_date: new Date(date) }, orderBy: { version_no: "desc" } }),
  ]);
  if (!template) return <PageHeader title="Daily 15-Parameter Checklist" subtitle="No active checklist template is loaded." />;
  const escalating = template.checklist_parameter.filter((p) => p.participates_in_escalation).length;

  return (
    <div className="space-y-4">
      <PageHeader title="Daily 15-Parameter Checklist" subtitle={`Reporting date ${fmtDate(date)} · due by ${late.dueAt ? fmtDateTime(late.dueAt).split(", ")[1] : "the due time"} IST`} />
      <Note>
        Template {template.template_code} v{template.version_no} ({template.approval_status.toLowerCase()}). The parameter wording below is a placeholder until HMIL approves the checklist.
        {" "}{escalating} parameters count toward the 10:00 / 11:00 escalation; the others are recorded only.
      </Note>
      {today.length > 0 && (
        <Card title="Already submitted today">
          <ul className="text-sm text-slate-600">
            {today.map((t) => <li key={t.submission_id}>Version {t.version_no} at {fmtDateTime(t.submitted_at)}{t.is_late && <> · <Badge tone="yellow">late</Badge> {t.delay_reason}</>}</li>)}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Submitting again adds a new version; earlier answers are kept.</p>
        </Card>
      )}
      <SubmitForm action={submitChecklist} late={late.late} dueLabel={late.dueAt ? `${fmtDateTime(late.dueAt).split(", ")[1]} due time` : undefined} submitLabel="Submit checklist">
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50"><tr>
              {["#", "Parameter", "Type", "Response", "Remarks"].map((h) => <th key={h} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {template.checklist_parameter.map((p) => (
                <tr key={p.checklist_parameter_id}>
                  <td className="px-3 py-2 font-mono text-xs">{p.parameter_code}</td>
                  <td className="px-3 py-2">{p.parameter_name}{!p.participates_in_escalation && <span className="ml-2 text-xs text-slate-400">(not escalated)</span>}{!p.is_mandatory && <span className="ml-2 text-xs text-slate-400">(optional)</span>}</td>
                  <td className="px-3 py-2 text-xs text-slate-500">{TYPE_HINT[p.response_type] ?? p.response_type}</td>
                  <td className="px-3 py-2"><Answer id={p.checklist_parameter_id} type={p.response_type} options={p.response_options as string[] | null} /></td>
                  <td className="px-3 py-2"><input name={`r.${p.checklist_parameter_id}`} maxLength={1000} className="w-48 rounded border border-slate-300 px-2 py-1 text-sm" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SubmitForm>
    </div>
  );
}
