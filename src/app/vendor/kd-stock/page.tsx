import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { fgRows } from "@/lib/vendor-data";
import { lateness } from "@/lib/submissions";
import { SubmitForm, NumInput } from "@/components/submit-form";
import { PageHeader, Note, Badge } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";
import { submitKdStock } from "./actions";

const th = "whitespace-nowrap px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 text-sm text-slate-700";
const BAND_TONE: Record<string, string> = { GREEN: "green", YELLOW: "yellow", RED: "red", CRITICAL_RED: "red" };
const BAND_LABEL: Record<string, string> = { GREEN: "Normal", YELLOW: "Warning", RED: "Critical", CRITICAL_RED: "Critical" };

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
  const rows = await fgRows(s.vendorId!, date, "KD");
  const late = await lateness(s.vendorId!, "KD_STOCK", date);
  // Latest weekly KD position per material, banded with the database norm (analytics.fn_band).
  const last = await prisma.$queryRaw<{ allocation_id: string; reporting_date: Date; available_kd_stock_qty: number | null; transit_qty: number | null; vendor_reported_coverage_days: number | null; band: string | null; target_days: number | null; version_no: number }[]>`
    SELECT DISTINCT ON (x.allocation_id) x.allocation_id, s.reporting_date, x.available_kd_stock_qty::float, x.transit_qty::float,
           x.vendor_reported_coverage_days::float, s.version_no, n.target_days::float,
           analytics.fn_band(x.vendor_reported_coverage_days, n.target_days, n.warning_days, n.critical_days) AS band
    FROM vendor_ops.kd_stock_position x
    JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
    LEFT JOIN LATERAL analytics.fn_norm_for(x.allocation_id, s.reporting_date) n ON TRUE
    WHERE s.vendor_id = ${s.vendorId}::uuid AND s.status IN ('SUBMITTED','VALIDATED')
    ORDER BY x.allocation_id, s.reporting_date DESC, s.version_no DESC`;
  const lastMap = new Map(last.map((l) => [l.allocation_id, l]));
  const isMonday = new Date(date + "T00:00:00Z").getUTCDay() === 1;

  return (
    <div className="space-y-4">
      <PageHeader title="KD Part Stock Availability" subtitle={`Reporting date ${fmtDate(date)} · imported/KD materials only`} />
      <Note>KD stock is due on Monday mornings{isMonday ? " (today)" : ""}. Status uses the working baseline in the database: 45+ days normal, 35 to under 45 warning, under 35 critical. That threshold still needs HMIL confirmation.</Note>
      {rows.length === 0 ? <Note>You have no KD materials allocated, so this update does not apply to you.</Note> : (
        <SubmitForm action={submitKdStock} late={late.late} dueLabel={late.dueAt ? `${fmtDateTime(late.dueAt).split(", ")[1]} due time` : undefined} submitLabel="Submit KD stock">
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50"><tr>
                <th className={th}>Plant / Shop</th><th className={th}>KD material</th><th className={th}>Available KD stock</th><th className={th}>Transit</th><th className={th}>Required</th><th className={th}>Coverage days</th><th className={th}>Remarks</th><th className={th}>Last weekly update</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const l = lastMap.get(r.allocation_id);
                  return (
                    <tr key={r.allocation_id}>
                      <td className={td}>{r.plant_code} · {r.shop_name}</td>
                      <td className={td}><span className="font-mono text-xs">{r.material_number}</span> · {r.material_name}</td>
                      {(["avail", "transit", "req", "days"] as const).map((f) => <td key={f} className={td}><NumInput name={`${f}.${r.allocation_id}`} /></td>)}
                      <td className={td}><input name={`remarks.${r.allocation_id}`} maxLength={1000} className="w-40 rounded border border-slate-300 px-2 py-1 text-sm" /></td>
                      <td className={`${td} text-xs`}>
                        {l ? <>{fmtDate(l.reporting_date)} · {fmtQty(l.vendor_reported_coverage_days)} days {l.band && <Badge tone={BAND_TONE[l.band]}>{BAND_LABEL[l.band]}</Badge>}</> : <Badge tone="grey">No update</Badge>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SubmitForm>
      )}
    </div>
  );
}
