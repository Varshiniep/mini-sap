import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { PageHeader, Kpi } from "@/components/ui";
import { AlertList, checklistAlerts } from "@/components/screens/checklist";
import { markAlertRead } from "./actions";

export default async function Page({ searchParams }: PageProps<"/mrp/alerts">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const open = sp.open === "1";
  const rows = await checklistAlerts(s.userId, { open });
  const today = businessToday();
  const todays = rows.filter((r) => r.reporting_date.toISOString().slice(0, 10) === today);
  return (
    <div className="space-y-4">
      <PageHeader title="Alerts & Escalations" subtitle="Checklist alerts for your vendors, last 14 days. Red until the vendor submits, then green."
        actions={<form action={markAlertRead}><input type="hidden" name="id" value="all" /><button className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm hover:bg-slate-50">Mark all read</button></form>} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi label="Open (red) today" value={todays.filter((r) => r.alert_status === "OPEN").length} />
        <Kpi label="Vendor submitted (green) today" value={todays.filter((r) => r.alert_status !== "OPEN").length} />
        <Kpi label="Alerts in 14 days" value={rows.length} />
      </div>
      <div className="flex gap-3 text-sm">
        <Link href="/mrp/alerts" className={!open ? "font-semibold text-brand-600" : "text-slate-500"}>All</Link>
        <Link href="/mrp/alerts?open=1" className={open ? "font-semibold text-brand-600" : "text-slate-500"}>Open only</Link>
      </div>
      <AlertList rows={rows} markReadAction={markAlertRead} />
    </div>
  );
}
