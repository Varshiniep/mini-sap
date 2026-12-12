import { Prisma } from "@/generated/prisma/client";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { fgRows, l2Mappings, latestToday } from "@/lib/vendor-data";
import { lateness } from "@/lib/submissions";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note } from "@/components/ui";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { addL2Mapping, submitL2Stock } from "./actions";
import { L2Table, type L2TableRow } from "./l2-table";
import { AddMapping } from "./add-mapping";

type Last = {
  required_qty: Prisma.Decimal | null; available_stock_qty: Prisma.Decimal | null; transit_qty: Prisma.Decimal | null;
  expected_replenishment_date: Date | null; expected_replenishment_qty: Prisma.Decimal | null; vendor_reported_coverage_days: Prisma.Decimal | null;
};
const IST = "Asia/Kolkata";
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
  const [maps, last, late, fgs, saved] = await Promise.all([
    l2Mappings(s.vendorId!, date),
    latestToday<Last>("l2_stock_position", "mapping_id", s.vendorId!, date),
    lateness(s.vendorId!, "L2_STOCK", date),
    fgRows(s.vendorId!, date),
    prisma.$queryRaw<{ mapping_id: string; at: Date }[]>`
      SELECT x.mapping_id, max(s.submitted_at) AS at FROM vendor_ops.l2_stock_position x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE x.vendor_id = ${s.vendorId}::uuid AND s.status IN ('SUBMITTED','VALIDATED') GROUP BY 1`,
  ]);
  const savedBy = new Map(saved.map((x) => [x.mapping_id, x.at]));
  const rows: L2TableRow[] = maps.map((m) => {
    const l = last.get(m.mapping_id);
    const at = savedBy.get(m.mapping_id) ?? null;
    const days = n(l?.vendor_reported_coverage_days);
    return {
      mappingId: m.mapping_id,
      plantCode: m.plant_code,
      shopName: m.shop_name,
      fgNumber: m.fg_number,
      fgName: m.fg_name,
      vendorFgPart: m.vendor_fg_part_number,
      l2Number: m.l2_number,
      l2Name: m.l2_name,
      usage: Number(m.usage_qty_per_fg),
      subVendor: m.sub_vendor_name,
      location: m.location,
      source: m.source_type,
      reference: m.three_day_qty !== null ? Math.round(Number(m.three_day_qty) * Number(m.usage_qty_per_fg)) : null,
      req: n(l?.required_qty),
      avail: n(l?.available_stock_qty),
      transit: n(l?.transit_qty),
      expDate: l?.expected_replenishment_date ? l.expected_replenishment_date.toISOString().slice(0, 10) : null,
      expQty: n(l?.expected_replenishment_qty),
      days: days !== null && Number.isInteger(days) ? days : null,
      updatedOn: at ? at.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: IST }) : null,
      updatedTime: at ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: IST }) : null,
    };
  });
  const version = rows.map((r) => `${r.mappingId}${r.updatedTime ?? ""}`).join("|");
  const fgOptions = fgs.map((f) => ({ id: f.allocation_id, label: `${f.material_number} · ${f.material_name} (${f.plant_code} ${f.shop_name})` }));

  return (
    <div className="space-y-4">
      <PageHeader title="L2 Sub-Part Stock Availability" subtitle={`Reporting date ${fmtDate(date)} · your FG-to-L2 sub-parts and today's stock in one place`} />
      {late.late && <Note>The due time has passed and you have not sent this update today, so a delay reason is required.</Note>}
      {rows.length === 0 ? <Note>No L2 sub-parts yet. Add your first one below.</Note> : (
        <SubmitForm action={submitL2Stock} late={late.late} dueLabel={late.dueAt ? `${fmtDateTime(late.dueAt).split(", ")[1]} due time` : undefined} submitLabel="Submit L2 availability">
          <Note>
            Type today&apos;s required quantity, available stock, transit and coverage days (whole days) for each sub-part. The grey reference figure (FG 3-day plan × usage) is only a guide.
            If available stock is below the requirement, the box turns red and the expected replenishment date and quantity are needed.
            Updated on fills in by itself when you save, and the tick appears when the row is complete. Leave a whole row blank to skip it.
          </Note>
          <L2Table key={version} rows={rows} />
        </SubmitForm>
      )}
      {fgOptions.length > 0 && <AddMapping action={addL2Mapping} fgOptions={fgOptions} />}
    </div>
  );
}
