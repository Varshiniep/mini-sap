import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { Card, Kpi, PageHeader, Badge, DataTable } from "@/components/ui";
import { loadVendorProfile } from "@/components/screens/vendor-detail";
import { MODULE_LABEL, moduleSubmissions } from "@/components/screens/compliance";
import { kdWeekMonday } from "@/lib/kd-subparts";
import { VENDOR_CATEGORY_LABEL, fmtDate, fmtDateTime, fmtQty } from "@/lib/format";

const IST = "Asia/Kolkata";
/** Minutes since midnight, IST. */
function istMinutes(d = new Date()) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).split(":").map(Number);
  return h * 60 + m;
}
const partType = (t: string) => (t === "KD" ? "KD" : "LP");

type Work = { key: string; label: string; href: string; doneAt: Date | null; note?: string };

export default async function VendorDashboard() {
  const s = await requireRole("VENDOR");
  const today = businessToday();
  const profile = s.vendorId ? await loadVendorProfile(s.vendorId) : null;
  if (!profile) return <PageHeader title="Vendor Dashboard" subtitle="This login is not linked to a vendor record." />;
  const { vendor, allocations } = profile;
  const week = kdWeekMonday(today);

  const [subs, unreadCount, unread, recent, todayReq, l2Count, kdWeek, shortages] = await Promise.all([
    moduleSubmissions([vendor.vendor_id], today),
    prisma.notification.count({ where: { user_id: s.userId, read_at: null } }),
    prisma.notification.findMany({ where: { user_id: s.userId, read_at: null }, orderBy: { created_at: "desc" }, take: 5 }),
    prisma.vendor_submission.findMany({ where: { vendor_id: vendor.vendor_id }, orderBy: { submitted_at: "desc" }, take: 6 }),
    prisma.$queryRaw<{ lines: bigint; three_day: number | null }[]>`
      SELECT count(*) AS lines, sum(three_day_qty)::float AS three_day
      FROM reporting.fact_plan_requirement
      WHERE vendor_id = ${vendor.vendor_id}::uuid AND is_active_version AND requirement_date = ${today}::date`,
    prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM core.fg_l2_mapping WHERE vendor_id = ${vendor.vendor_id}::uuid AND status = 'ACTIVE'`,
    prisma.$queryRaw<{ at: Date | null }[]>`
      SELECT max(submitted_at) AS at FROM vendor_ops.vendor_submission
      WHERE vendor_id = ${vendor.vendor_id}::uuid AND module_code = 'KD_STOCK' AND reporting_date = ${week}::date AND status IN ('SUBMITTED','VALIDATED')`,
    // The plan revision notice is shown only while the MRP has an open stock-shortage follow-up with this vendor.
    prisma.vendor_followup.findMany({
      where: { vendor_id: vendor.vendor_id, issue_category: "FG_SHORTAGE", status: { in: ["OPEN", "IN_PROGRESS"] } },
      orderBy: { followup_date: "desc" },
      take: 5,
    }),
  ]);
  const revisions = shortages.length === 0 ? [] : await prisma.production_plan_version.findMany({
    where: { revision_date: { not: null }, production_plan_line: { some: { vendor_material_allocation: { vendor_id: vendor.vendor_id } } } },
    include: { production_plan: true },
    orderBy: { revision_date: "desc" },
    take: 3,
  });

  const mine = subs.get(vendor.vendor_id) ?? new Map<string, Date>();
  const lp = allocations.filter((a) => partType(a.material.material_type) === "LP");
  const kd = allocations.filter((a) => partType(a.material.material_type) === "KD");
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();   // 1 = Monday (KD week)
  const workingDay = true;   // HMI produces every day, Sundays included
  const pastDue = istMinutes() >= 10 * 60;
  const pastEscalation = istMinutes() >= 10 * 60 + 31;

  const work: Work[] = [];
  if (workingDay) {
    if (lp.length) {
      work.push({ key: "FG_STOCK", label: "FG Stock Details (incl. 4-hour plan)", href: "/vendor/fg-stock", doneAt: mine.get("FG_STOCK") ?? null });
      work.push({ key: "FG_COVERAGE", label: "FG Stock Coverage Report", href: "/vendor/fg-coverage-report", doneAt: mine.get("FG_COVERAGE") ?? null });
    }
    if (Number(l2Count[0]?.n ?? 0) > 0) work.push({ key: "L2_STOCK", label: "L2 Sub-Part Stock Availability", href: "/vendor/l2-stock", doneAt: mine.get("L2_STOCK") ?? null });
    work.push({ key: "CHECKLIST", label: "Daily Checklist", href: "/vendor/checklist", doneAt: mine.get("CHECKLIST") ?? null });
  }
  // KD stock is weekly (Monday) and only for KD parts; it stays on the list until this week's update is sent.
  if (kd.length && (dow === 1 || !kdWeek[0]?.at)) {
    work.push({ key: "KD_STOCK", label: "KD Part Stock Availability (Weekly)", href: "/vendor/kd-stock", doneAt: kdWeek[0]?.at ?? null,
      note: dow === 1 ? "Due Monday 10:00" : `Overdue since Monday ${fmtDate(week)}` });
  }
  const pending = work.filter((w) => !w.doneAt);
  const checklistPending = pending.some((w) => w.key === "CHECKLIST");

  return (
    <div className="space-y-6">
      <PageHeader title="Vendor Dashboard" subtitle={`${vendor.vendor_name} · ${vendor.vendor_code} · ${VENDOR_CATEGORY_LABEL[vendor.vendor_category]} · Reporting date ${fmtDate(today)}`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Supplied Parts" value={allocations.length} hint={`LP ${lp.length} · KD ${kd.length}`} />
        <Kpi label="Pending Updates – Today" value={pending.length} hint={`${work.length - pending.length} of ${work.length} completed`} />
        <Kpi label="Production Plan Lines – Today" value={Number(todayReq[0]?.lines ?? 0)} hint={`Three-day requirement ${fmtQty(todayReq[0]?.three_day ?? 0)}`} href={`/vendor/production-plan?date=${today}`} />
        <Kpi label="Unread Notifications" value={unreadCount} href="/vendor/alerts?unread=1" />
      </div>

      {pastDue && pending.length > 0 && (
        <section data-alerts className="rounded-lg border border-red-200 bg-red-50 p-4">
          <h2 className="text-sm font-semibold text-red-800">Alerts – Submission Overdue (after 10:00)</h2>
          <ul className="mt-2 space-y-1 text-sm text-red-900">
            {checklistPending && (
              <li>
                Daily Checklist not submitted. A reminder has been e-mailed to you.
                {pastEscalation && <strong> Immediate action required: escalated to your MRP and Chief MRP.</strong>}{" "}
                <Link href="/vendor/checklist" className="font-medium underline">Submit now</Link>
              </li>
            )}
            {pending.filter((w) => w.key !== "CHECKLIST").map((w) => (
              <li key={w.key}>{w.label} not updated. <Link href={w.href} className="font-medium underline">Update now</Link></li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Updates Due – Today">
          {work.length === 0 ? <p className="text-sm text-slate-400">No updates are due today.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {work.map((w) => (
                <li key={w.key} data-work={w.key} className="flex items-center justify-between py-2">
                  <span>
                    <Link className="text-brand-600 hover:underline" href={w.href}>{w.label}</Link>
                    {w.note && <span className="ml-2 text-xs text-slate-500">{w.note}</span>}
                  </span>
                  {w.doneAt
                    ? <Badge tone="green">Updated {fmtDateTime(w.doneAt).split(", ")[1]}</Badge>
                    : <Badge tone={pastDue ? "red" : "grey"}>{pastDue ? "Overdue" : "Pending"}</Badge>}
                </li>
              ))}
            </ul>
          )}
          {workingDay && <p className="mt-3 text-xs text-slate-500">Daily updates are due by 10:00 IST (Monday to Saturday).</p>}
        </Card>
        <Card title={`Unread Notifications (${unreadCount})`} actions={<Link href="/vendor/alerts" className="text-xs text-brand-600 hover:underline">View all</Link>}>
          {unread.length === 0 ? <p className="text-sm text-slate-400">No unread notifications.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {unread.map((n) => (
                <li key={n.notification_id} className="py-2">
                  <div className="font-medium text-slate-800">{n.title}</div>
                  <div className="text-xs text-slate-500">{fmtDateTime(n.created_at)}{n.message ? ` · ${n.message}` : ""}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {shortages.length > 0 && (
        <Card title="Production Plan Revision – Stock Shortage">
          <ul className="space-y-2 text-sm">
            {shortages.map((f) => (
              <li key={f.followup_id} className="text-red-800">
                <span className="font-medium">MRP shortage notice {fmtDate(f.followup_date)}:</span> {f.issue_description}
                {f.expected_resolution_date && <span className="text-slate-500"> · expected resolution {fmtDate(f.expected_resolution_date)}</span>}
              </li>
            ))}
          </ul>
          {revisions.length > 0 && (
            <ul className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-sm">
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
      )}

      <Card title={`Supplied Parts (LP ${lp.length} / KD ${kd.length})`}>
        <DataTable
          rows={allocations}
          rowKey={(a) => a.allocation_id}
          columns={[
            { key: "sno", header: "S.No", cell: (a) => allocations.indexOf(a) + 1 },
            { key: "num", header: "Material No", cell: (a) => <span className="font-mono text-xs">{a.material.material_number}</span> },
            { key: "name", header: "Description", cell: (a) => a.material.material_name },
            { key: "plant", header: "Plant", cell: (a) => a.shop.plant.plant_code },
            { key: "shop", header: "Shop", cell: (a) => a.shop.shop_name },
            { key: "type", header: "LP / KD", cell: (a) => <Badge tone={partType(a.material.material_type) === "KD" ? "blue" : "grey"}>{partType(a.material.material_type)}</Badge> },
          ]}
        />
      </Card>

      <Card title="Recent Submissions">
        <ul className="divide-y divide-slate-100 text-sm">
          {recent.map((r) => (
            <li key={r.submission_id} className="flex justify-between py-2">
              <Link className="hover:underline" href={`/vendor/history/${r.submission_id}`}>{MODULE_LABEL[r.module_code]} · {fmtDate(r.reporting_date)} · v{r.version_no}{r.is_late && <span className="ml-2 text-amber-700">late</span>}</Link>
              <span className="text-slate-500">{fmtDateTime(r.submitted_at)}</span>
            </li>
          ))}
          {recent.length === 0 && <li className="py-2 text-slate-400">No submissions yet.</li>}
        </ul>
      </Card>
    </div>
  );
}
