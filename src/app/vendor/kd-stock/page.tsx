import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { prisma } from "@/lib/db";
import { lateness } from "@/lib/submissions";
import { kdLines, kdWeekMonday, vendorHasKd } from "@/lib/kd-subparts";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { addKdSubpart, submitKdStock } from "./actions";
import { KdTable, type KdTableRow } from "./kd-table";
import { AddSubpart } from "./add-subpart";

const IST = "Asia/Kolkata";
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export default async function Page() {
  const s = await requireRole("VENDOR");
  const today = businessToday();
  // KD stock is updated once a week, on Monday, and only for KD parts.
  const week = kdWeekMonday(today);
  if (!(await vendorHasKd(s.vendorId!))) {
    return (
      <div className="space-y-4">
        <PageHeader title="KD Part Stock Availability" subtitle="Weekly update (every Monday) for KD parts only" />
        <Note>You do not supply any KD parts, so there is nothing to update here.</Note>
      </div>
    );
  }
  const [lines, late, ends] = await Promise.all([
    kdLines(s.vendorId!, week),
    lateness(s.vendorId!, "KD_STOCK", week),
    prisma.$queryRaw<{ allocation_id: string; material_number: string; material_name: string; plant_code: string; shop_name: string }[]>`
      SELECT a.allocation_id, m.material_number, m.material_name, p.plant_code, sh.shop_name
      FROM core.vendor_material_allocation a
      JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'KD'
      JOIN core.shop sh ON sh.shop_id = a.shop_id JOIN core.plant p ON p.plant_id = sh.plant_id
      WHERE a.vendor_id = ${s.vendorId}::uuid AND a.status = 'ACTIVE'
      ORDER BY m.material_number, p.plant_code`,
  ]);
  const rows: KdTableRow[] = lines.map((l) => {
    const at = l.savedAt ? new Date(l.savedAt) : null;
    return {
      ...l,
      eta: l.eta.map(dmy).join(", "),
      remarks: l.remarks ?? "",
      updatedOn: at ? at.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: IST }) : null,
      updatedTime: at ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: IST }) : null,
    };
  });
  const version = rows.map((r) => `${r.id}${r.updatedTime ?? ""}`).join("|");
  const endItems = ends.map((e) => ({ id: e.allocation_id, label: `${e.material_number} · ${e.material_name} (${e.plant_code} ${e.shop_name})` }));

  return (
    <div className="space-y-4">
      <PageHeader title="KD Part Stock Availability" subtitle={`Weekly update for KD parts only · week of Monday ${fmtDate(week)} · due Monday 10:00`} />
      {late.late && <Note>Monday 10:00 has passed and this week&apos;s KD update has not been sent, so a delay reason is required.</Note>}
      {rows.length === 0 ? <Note>No sub-parts listed for your KD parts yet. Add your first one below.</Note> : (
        <SubmitForm action={submitKdStock} late={late.late} dueLabel="Monday 10:00 due time" submitLabel="Submit KD stock">
          <Note>
            Update this once a week, every Monday by 10:00. Only your KD parts are listed; LP parts are not updated here.
            For each sub-part enter the sub-part stock (do not include in-transit qty), the coverage days at plant end only (whole days), the in-transit qty (0 if none) and, when something is in transit, the ETA date to Chennai.
            Updated on fills in by itself when you save, and the tick appears when the row is complete. Leave a whole row blank to skip it.
          </Note>
          <KdTable key={version} rows={rows} />
        </SubmitForm>
      )}
      {endItems.length > 0 && <AddSubpart action={addKdSubpart} endItems={endItems} />}
    </div>
  );
}
