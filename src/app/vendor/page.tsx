import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { Card, Kpi, PageHeader, Badge } from "@/components/ui";
import { loadVendorProfile } from "@/components/screens/vendor-detail";
import { ComplianceBadge, MODULES, MODULE_LABEL, moduleSubmissions } from "@/components/screens/compliance";
import { VENDOR_CATEGORY_LABEL, fmtDate, fmtDateTime, fmtQty } from "@/lib/format";

const MODULE_HREF: Record<string, string> = {
  FG_STOCK: "/vendor/fg-stock?tab=stock", FG_COVERAGE: "/vendor/fg-stock?tab=coverage", ROLLING_PLAN: "/vendor/fg-stock?tab=rolling",
  L2_STOCK: "/vendor/l2-stock", KD_STOCK: "/vendor/kd-stock", CHECKLIST: "/vendor/checklist",
};

export default async function VendorDashboard() {
  const s = await requireRole("VENDOR");
  const today = businessToday();
  const profile = s.vendorId ? await loadVendorProfile(s.vendorId) : null;
  if (!profile) return <PageHeader title="Dashboard" subtitle="This login is not linked to a vendor record." />;
  const { vendor, allocations, assignment } = profile;

  const [compliance, subs, unread, recent, todayReq, revisions] = await Promise.all([
    prisma.vendor_daily_compliance.findFirst({ where: { vendor_id: vendor.vendor_id, reporting_date: new Date(today) } }),
    moduleSubmissions([vendor.vendor_id], today),
    prisma.notification.count({ where: { user_id: s.userId, read_at: null } }),
    prisma.vendor_submission.findMany({ where: { vendor_id: vendor.vendor_id }, orderBy: { submitted_at: "desc" }, take: 6 }),
    prisma.$queryRaw<{ lines: bigint; three_day: number | null }[]>`
      SELECT count(*) AS lines, sum(three_day_qty)::float AS three_day
      FROM reporting.fact_plan_requirement
      WHERE vendor_id = ${vendor.vendor_id}::uuid AND is_active_version AND requirement_date = ${today}::date`,
    prisma.production_plan_version.findMany({
      where: { revision_date: { not: null }, production_plan_line: { some: { vendor_material_allocation: { vendor_id: vendor.vendor_id } } } },
      include: { production_plan: true },
      orderBy: { revision_date: "desc" },
      take: 3,
    }),
  ]);
  const mine = subs.get(vendor.vendor_id) ?? new Map();
  const hasKd = allocations.some((a) => a.material.material_type === "KD");
  const plants = [...new Set(allocations.map((a) => a.shop.plant.plant_code))].sort();
  const shops = [...new Set(allocations.map((a) => a.shop.shop_name))].sort();

  return (
    <div className="space-y-6">
      <PageHeader title={`Welcome, ${vendor.vendor_name}`} subtitle={`${vendor.vendor_code} · ${VENDOR_CATEGORY_LABEL[vendor.vendor_category]} · Reporting date ${fmtDate(today)}`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Assigned MRP" value={assignment?.mrp.mrp_name ?? "—"} hint={assignment?.mrp.mrp_code} />
        <Kpi label="Assigned materials" value={allocations.length} hint={`${plants.join(", ")} · ${shops.length} shop(s)`} href="/vendor/profile" />
        <Kpi label="Today's plan lines" value={Number(todayReq[0]?.lines ?? 0)} hint={`Three-day requirement ${fmtQty(todayReq[0]?.three_day ?? 0)}`} href={`/vendor/production-plan?date=${today}`} />
        <Kpi label="Unread alerts" value={unread} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Today's updates" actions={<ComplianceBadge status={compliance?.status} />}>
          <ul className="divide-y divide-slate-100 text-sm">
            {MODULES.filter((m) => m !== "KD_STOCK" || hasKd).map((m) => {
              const at = mine.get(m);
              return (
                <li key={m} className="flex items-center justify-between py-2">
                  <Link className="text-brand-600 hover:underline" href={MODULE_HREF[m]}>{MODULE_LABEL[m]}</Link>
                  {at ? <Badge tone="green">Updated {fmtDateTime(at).split(", ")[1]}</Badge> : <Badge tone="grey">Pending</Badge>}
                </li>
              );
            })}
          </ul>
          {compliance && (
            <p className="mt-3 text-xs text-slate-500">
              Due {fmtDateTime(compliance.due_at)} · grace ends {fmtDateTime(compliance.grace_end_at)} · {compliance.completed_module_count} of {compliance.applicable_module_count} modules complete
            </p>
          )}
        </Card>
        <Card title="Production plan revisions">
          {revisions.length === 0 ? <p className="text-sm text-slate-400">No revisions affecting your materials.</p> : (
            <ul className="space-y-2 text-sm">
              {revisions.map((r) => (
                <li key={r.plan_version_id}>
                  <Link className="font-medium text-brand-600 hover:underline" href={`/vendor/production-plan?plan=${r.production_plan.plan_code}&version=${r.version_no}&mode=compare`}>
                    {r.production_plan.plan_code} v{r.version_no}
                  </Link>{" "}
                  <span className="text-slate-500">revised {fmtDate(r.revision_date)}</span>
                  <div className="text-slate-600">{r.revision_reason}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Recent submissions">
        <ul className="divide-y divide-slate-100 text-sm">
          {recent.map((r) => (
            <li key={r.submission_id} className="flex justify-between py-2">
              <Link className="hover:underline" href={`/vendor/history/${r.submission_id}`}>{MODULE_LABEL[r.module_code]} · {fmtDate(r.reporting_date)} · v{r.version_no}{r.is_late && <span className="ml-2 text-amber-700">late</span>}</Link>
              <span className="text-slate-500">{fmtDateTime(r.submitted_at)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
