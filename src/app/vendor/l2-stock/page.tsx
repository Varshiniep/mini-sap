import { Prisma } from "@/generated/prisma/client";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { l2Mappings, latestToday } from "@/lib/vendor-data";
import { lateness } from "@/lib/submissions";
import { SubmitForm, NumInput } from "@/components/submit-form";
import { PageHeader, Note, Badge } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";
import { submitL2Stock } from "./actions";

type Last = { required_qty: Prisma.Decimal | null; available_stock_qty: Prisma.Decimal | null; transit_qty: Prisma.Decimal | null; expected_replenishment_date: Date | null; version_no: number };
const th = "whitespace-nowrap px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 text-sm text-slate-700";

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
  const [maps, last, late] = await Promise.all([
    l2Mappings(s.vendorId!, date),
    latestToday<Last>("l2_stock_position", "mapping_id", s.vendorId!, date),
    lateness(s.vendorId!, "L2_STOCK", date),
  ]);
  return (
    <div className="space-y-4">
      <PageHeader title="L2 Sub-Part Stock Availability" subtitle={`Reporting date ${fmtDate(date)} · mapped L2 parts and sub-vendors are filled in from FG-to-L2 Mapping`} />
      <Note>Enter the L2 requirement yourself. The &quot;reference&quot; column (FG three-day requirement × usage per FG) is shown only for guidance and is not copied into your figures. Transit stays separate from available stock.</Note>
      {maps.length === 0 ? <Note>No L2 sub-parts are mapped to your materials.</Note> : (
        <SubmitForm action={submitL2Stock} late={late.late} dueLabel={late.dueAt ? `${fmtDateTime(late.dueAt).split(", ")[1]} due time` : undefined} submitLabel="Submit L2 availability">
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50"><tr>
                <th className={th}>Plant / Shop</th><th className={th}>FG material</th><th className={th}>L2 material</th><th className={th}>Sub-vendor</th><th className={th}>Source</th><th className={th}>Reference</th>
                <th className={th}>Required</th><th className={th}>Available</th><th className={th}>Transit</th><th className={th}>Exp. replen. date</th><th className={th}>Exp. replen. qty</th><th className={th}>Coverage days</th><th className={th}>Remarks</th><th className={th}>Last today</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {maps.map((m) => {
                  const l = last.get(m.mapping_id);
                  const short = l && l.required_qty !== null && l.available_stock_qty !== null ? Number(l.required_qty) - Number(l.available_stock_qty) : null;
                  return (
                    <tr key={m.mapping_id}>
                      <td className={td}>{m.plant_code} · {m.shop_name}</td>
                      <td className={td}><span className="font-mono text-xs">{m.fg_number}</span> · {m.fg_name}</td>
                      <td className={td}><span className="font-mono text-xs">{m.l2_number}</span> · {m.l2_name}</td>
                      <td className={td}>{m.sub_vendor_code} · {m.sub_vendor_name}<div className="text-xs text-slate-400">{m.location}</div></td>
                      <td className={td}>{m.source_type}</td>
                      <td className={`${td} text-right text-xs text-slate-400 tabular-nums`}>{m.three_day_qty !== null ? fmtQty(Number(m.three_day_qty) * Number(m.usage_qty_per_fg)) : ""}</td>
                      {(["req", "avail", "transit"] as const).map((f) => <td key={f} className={td}><NumInput name={`${f}.${m.mapping_id}`} /></td>)}
                      <td className={td}><input type="date" name={`expdate.${m.mapping_id}`} className="rounded border border-slate-300 px-1 py-1 text-sm" /></td>
                      {(["expqty", "days"] as const).map((f) => <td key={f} className={td}><NumInput name={`${f}.${m.mapping_id}`} /></td>)}
                      <td className={td}><input name={`remarks.${m.mapping_id}`} maxLength={1000} className="w-36 rounded border border-slate-300 px-2 py-1 text-sm" /></td>
                      <td className={`${td} text-xs`}>
                        {l ? <>v{l.version_no} · req {fmtQty(l.required_qty)} · avail {fmtQty(l.available_stock_qty)} {short !== null && short > 0 ? <Badge tone="red">short {fmtQty(short)}</Badge> : short !== null ? <Badge tone="green">ok</Badge> : null}</> : <Badge tone="grey">Pending</Badge>}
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
