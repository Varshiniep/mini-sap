import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { visibleVendorIds, businessToday } from "@/lib/scope";
import { moduleSubmissions } from "@/components/screens/compliance";
import { Card, Kpi, PageHeader, Badge } from "@/components/ui";
import { PieChart } from "@/components/pie-chart";
import { fmtDate, fmtDateTime } from "@/lib/format";

const GREEN = "#16a34a", RED = "#dc2626", AMBER = "#f59e0b", ORANGE = "#ea580c";

export default async function MrpDashboard() {
  const s = await requireRole("MRP");
  const today = businessToday();
  const ids = (await visibleVendorIds(s)) ?? [];
  const [mrp, vendors, subs, ck, openAlerts] = await Promise.all([
    s.mrpId ? prisma.mrp.findUnique({ where: { mrp_id: s.mrpId } }) : null,
    prisma.vendor.findMany({ where: { vendor_id: { in: ids } }, select: { vendor_id: true, vendor_code: true, vendor_name: true }, orderBy: { vendor_code: "asc" } }),
    moduleSubmissions(ids, today),
    prisma.vendor_daily_compliance.findMany({ where: { vendor_id: { in: ids }, reporting_date: new Date(today) }, select: { vendor_id: true, checklist_status: true } }),
    prisma.notification.count({ where: { user_id: s.userId, alert_status: "OPEN", escalation_event_id: { not: null } } }),
  ]);
  const fgUpdated = vendors.filter((v) => subs.get(v.vendor_id)?.has("FG_STOCK")).length;
  const ckUpdated = vendors.filter((v) => subs.get(v.vendor_id)?.has("CHECKLIST")).length;
  const ckStatus = new Map(ck.map((c) => [c.vendor_id, c.checklist_status]));
  const timing = { onTime: 0, grace: 0, late: 0 };
  for (const v of vendors) {
    const st = ckStatus.get(v.vendor_id);
    if (!subs.get(v.vendor_id)?.has("CHECKLIST")) continue;
    if (st === "COMPLETED_IN_GRACE") timing.grace++;
    else if (st === "COMPLETED_AFTER_GRACE" || st === "COMPLETED_LATE") timing.late++;
    else timing.onTime++;
  }
  const notUpdated = vendors.filter((v) => !subs.get(v.vendor_id)?.has("FG_STOCK") || !subs.get(v.vendor_id)?.has("CHECKLIST"));
  const name = mrp?.mrp_name ?? s.fullName;

  return (
    <div className="space-y-6">
      <PageHeader title={`Welcome, ${name}`} subtitle={`${mrp?.mrp_code ?? "MRP"} · assigned with ${ids.length} vendors · reporting date ${fmtDate(today)}`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Assigned Vendors" value={ids.length} href="/mrp/vendors" />
        <Kpi label="FG Stock Updated" value={fgUpdated} hint={`${ids.length - fgUpdated} not updated`} href="/mrp/vendors" />
        <Kpi label="Checklist Updated" value={ckUpdated} hint={`${ids.length - ckUpdated} not updated`} href="/mrp/checklist" />
        <Kpi label="Checklist Not Updated" value={ids.length - ckUpdated} href="/mrp/checklist" />
        <Kpi label="Open Checklist Alerts" value={openAlerts} href="/mrp/alerts" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="FG Stock – Today">
          <PieChart title="FG stock" slices={[{ label: "Updated", value: fgUpdated, color: GREEN }, { label: "Not updated", value: ids.length - fgUpdated, color: RED }]} />
        </Card>
        <Card title="Daily Checklist – Today">
          <PieChart title="Daily checklist" slices={[{ label: "Updated", value: ckUpdated, color: GREEN }, { label: "Not updated", value: ids.length - ckUpdated, color: RED }]} />
        </Card>
        <Card title="Checklist Timing – Today">
          <PieChart title="Checklist timing" slices={[
            { label: "On time (by 10:00)", value: timing.onTime, color: GREEN },
            { label: "In grace (10:01–10:30)", value: timing.grace, color: AMBER },
            { label: "After grace time", value: timing.late, color: ORANGE },
            { label: "Not submitted", value: ids.length - ckUpdated, color: RED },
          ]} />
        </Card>
      </div>

      <Card title={`Vendors Yet to Update – Today (${notUpdated.length})`} actions={<Link href="/mrp/vendors" className="text-sm text-brand-600 hover:underline">Vendor monitoring</Link>}>
        {notUpdated.length === 0 ? <p className="text-sm text-slate-400">All vendors have updated FG stock and the checklist.</p> : (
          <ul className="divide-y divide-slate-100 text-sm">
            {notUpdated.map((v) => {
              const m = subs.get(v.vendor_id);
              return (
                <li key={v.vendor_id} className="flex items-center justify-between py-2">
                  <Link href={`/mrp/vendors/${v.vendor_code}`} className="text-brand-600 hover:underline">{v.vendor_code} · {v.vendor_name}</Link>
                  <span className="flex gap-2">
                    {m?.has("FG_STOCK") ? <Badge tone="green">FG stock {fmtDateTime(m.get("FG_STOCK")).split(", ")[1]}</Badge> : <Badge tone="red">FG stock pending</Badge>}
                    {m?.has("CHECKLIST") ? <Badge tone="green">Checklist {fmtDateTime(m.get("CHECKLIST")).split(", ")[1]}</Badge> : <Badge tone="red">Checklist pending</Badge>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
