import { requireRole } from "@/lib/dal";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, VendorSelect, Kpi, Note, inputCls, HEAT_BG } from "@/components/ui";
import { PlantSelect } from "@/components/plant-select";
import { fgDetailRows, FG_DAYS, type FgDetailRow } from "@/lib/fg-details";
import { lastWorkingDay, lpColour, plantCodes } from "@/lib/mrp-fg-coverage";
import { fmtDate, fmtDateTime, pickDate } from "@/lib/format";
import { ThreeDayValue } from "@/components/three-day";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 align-top text-sm text-slate-800 whitespace-nowrap";
const STOCK_LABELS = ["HMI stock", "Vendor WH", "T1 vendor", "Vendor transit", "T1 transit"];
const fmt = (n: number | null) => (n === null ? "–" : n.toLocaleString("en-IN"));

type Row = FgDetailRow & { vendorCode: string; vendorName: string };

/**
 * MRP view of the vendor portal's FG Stock Details: the same table the vendor fills,
 * read-only, for every assigned vendor on the chosen date.
 */
export default async function Page({ searchParams }: PageProps<"/mrp/coverage-status">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const [lastDay, plants, scoped] = await Promise.all([lastWorkingDay(today), plantCodes(), scopedVendors(s, sp.vendor)]);
  const date = pickDate(sp.date, lastDay);
  const { vendors, ids, code } = scoped;
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const picked = vendors.filter((v) => ids.includes(v.vendor_id));

  const perVendor = await Promise.all(
    picked.map(async (v) => (await fgDetailRows(v.vendor_id, date)).map((r): Row => ({ ...r, vendorCode: v.vendor_code, vendorName: v.vendor_name }))),
  );
  const noFg = picked.filter((_, i) => perVendor[i].length === 0);
  const rows = perVendor.flat().filter((r) => !plant || r.plantCode === plant);
  const reported = rows.filter((r) => r.createdAt !== null);
  const vendorsReported = new Set(reported.map((r) => r.vendorCode)).size;
  const colourOf = (d: number | null) => (d === null ? null : lpColour(d));
  const count = (c: string) => rows.filter((r) => colourOf(r.coverDays) === c).length;

  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Stock Details" subtitle={`Exactly what your vendors entered in the vendor portal · ${fmtDate(date)} · ${picked.length} vendors`} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="Vendor"><VendorSelect vendors={vendors} value={code} /></FilterField>
      </FilterBar>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Vendors reported" value={`${vendorsReported} / ${picked.length}`} />
        <Kpi label="Materials reported" value={`${reported.length} / ${rows.length}`} />
        <Kpi label="Below D+2 (red)" value={count("RED")} />
        <Kpi label="Exactly D+2" value={count("ORANGE")} />
        <Kpi label="Above D+2 (green)" value={count("GREEN")} />
      </div>
      <Card title={`FG stock details on ${fmtDate(date)}`}>
        <Note>
          Read-only copy of the vendor&apos;s FG Stock Details screen. The small grey figure under each D+n quantity is the plan requirement; a quantity below plan is red and shows the vendor&apos;s remark.
          Stock coverage days are coloured by the LP/FG norm (minimum D+2).
        </Note>
        {noFg.length > 0 && (
          <p data-no-fg className="mt-2 text-sm text-slate-600">
            No FG materials (KD vendors, see KD Monitoring): {noFg.map((v) => <span key={v.vendor_code} data-vendor={v.vendor_code} className="mr-2 font-medium">{v.vendor_code}</span>)}
          </p>
        )}
        <div className="mt-3 max-h-[70vh] overflow-auto">
          <table data-stock-details className="w-full border-collapse">
            <thead className="sticky top-0">
              <tr>
                {["S.No", "Vendor", "Date", "Plant", "Shop", "Material No", "Material Description", "3-day plan", "4-hour plan", ...STOCK_LABELS].map((h) => <th key={h} className={th}>{h}</th>)}
                {Array.from({ length: FG_DAYS }, (_, k) => <th key={k} className={th}>D+{k}</th>)}
                {["Stock coverage days", "Created on", "Changed on"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td className={td} colSpan={14 + FG_DAYS + 3}>No FG materials for this selection.</td></tr>}
              {rows.map((r, i) => {
                const c = colourOf(r.coverDays);
                return (
                  <tr key={`${r.vendorCode}-${r.allocationId}`} data-vendor={r.vendorCode} data-material={r.materialNumber}>
                    <td className={`${td} text-right tabular-nums`}>{i + 1}</td>
                    <td className={td}><span className="font-medium">{r.vendorCode}</span> <span className="text-slate-500">{r.vendorName}</span></td>
                    <td className={td}>{fmtDate(date)}</td>
                    <td className={td}>{r.plantCode}</td>
                    <td className={td}>{r.shopName}</td>
                    <td className={`${td} font-mono text-xs`}>{r.materialNumber}</td>
                    <td className={td}>{r.materialName}</td>
                    <td className={`${td} bg-brand-50 text-right font-semibold tabular-nums`}><ThreeDayValue total={r.threeDay} parts={r.threeParts} /></td>
                    <td className={`${td} bg-amber-50 text-right tabular-nums`}>{fmt(r.fourHour)}</td>
                    {r.stock.map((q, j) => <td key={j} className={`${td} text-right tabular-nums`}>{fmt(q)}</td>)}
                    {Array.from({ length: FG_DAYS }, (_, k) => {
                      const req = r.plan[k], q = r.cover[k];
                      if (req === null) return <td key={k} className={`${td} text-center text-slate-400`} title="No production on this day">–</td>;
                      const short = q !== null && q < req;
                      return (
                        <td key={k} className={`${td} text-right tabular-nums ${short ? "bg-red-50 text-red-700" : ""}`}>
                          <div className={short ? "font-semibold" : ""}>{fmt(q)}</div>
                          <div className="text-[10px] text-slate-400">plan {req}</div>
                          {short && r.remarks[k] && <div className="max-w-40 whitespace-normal text-left text-[11px] text-red-600">{r.remarks[k]}</div>}
                        </td>
                      );
                    })}
                    <td className={`${td} text-center font-semibold ${c ? HEAT_BG[c] : "text-slate-400"}`}>{r.coverDays === null ? "Not reported" : `D+${r.coverDays}`}</td>
                    <td className={`${td} text-xs text-slate-500`}>{r.createdAt ? fmtDateTime(r.createdAt) : "–"}</td>
                    <td className={`${td} text-xs text-slate-500`}>{r.changedAt ? fmtDateTime(r.changedAt) : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
