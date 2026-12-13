import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, Badge, DataTable, FilterBar, FilterField, VendorSelect, Kpi, Note, inputCls } from "@/components/ui";
import { vendorCoverageStatus, LP_MIN_DAYS, KD_MIN_DAYS } from "@/lib/mrp-fg-coverage";
import { fmtDate, qs } from "@/lib/format";
import { SendEmailForm, type FuVendor } from "./new-form";
import { ISSUES } from "./issues";
import { updateFollowup } from "./actions";

const TONE: Record<string, string> = { OPEN: "red", IN_PROGRESS: "yellow", RESOLVED: "green", CLOSED: "grey" };
const LATE = ["MISSED", "COMPLETED_AFTER_GRACE", "COMPLETED_LATE"];
const issueLabel = (c: string) => ISSUES.find((i) => i.value === c)?.label ?? c.replaceAll("_", " ").toLowerCase();

export default async function Page({ searchParams }: PageProps<"/mrp/followups">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const all = await scopedVendors(s);
  const { ids, code } = await scopedVendors(s, sp.vendor);
  const allIds = all.vendors.map((v) => v.vendor_id);
  const status = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"].includes(sp.status ?? "") ? sp.status : undefined;
  const [rows, cov, ck, master, users, planToday] = await Promise.all([
    prisma.vendor_followup.findMany({
      where: { mrp_id: s.mrpId ?? "00000000-0000-0000-0000-000000000000", vendor_id: { in: ids }, ...(status ? { status } : {}) },
      include: { vendor: { select: { vendor_code: true, vendor_name: true } } },
      orderBy: [{ followup_date: "desc" }, { created_at: "desc" }],
      take: 200,
    }),
    vendorCoverageStatus(allIds, today),
    prisma.vendor_daily_compliance.findMany({ where: { vendor_id: { in: allIds }, reporting_date: new Date(today) }, select: { vendor_id: true, checklist_status: true } }),
    prisma.vendor.findMany({ where: { vendor_id: { in: allIds } }, select: { vendor_id: true, email: true } }),
    prisma.app_user.findMany({ where: { vendor_id: { in: allIds }, email: { not: null } }, select: { vendor_id: true, email: true } }),
    prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM planning.production_plan_line l
      JOIN planning.production_plan_version v ON v.plan_version_id = l.plan_version_id AND v.status = 'ACTIVE'
      WHERE l.requirement_date = ${today}::date`,
  ]);
  const ckBy = new Map(ck.map((c) => [c.vendor_id, c.checklist_status ?? "PENDING"]));
  const mailBy = new Map(master.map((m) => [m.vendor_id, m.email]));
  for (const u of users) if (u.vendor_id && !mailBy.get(u.vendor_id)) mailBy.set(u.vendor_id, u.email);
  const covBy = new Map(cov.map((c) => [c.vendorId, c]));
  const fuVendors: FuVendor[] = all.vendors.map((v) => {
    const c = covBy.get(v.vendor_id);
    return {
      vendor_id: v.vendor_id, vendor_code: v.vendor_code, vendor_name: v.vendor_name, email: mailBy.get(v.vendor_id) ?? null,
      fgDays: c?.fgDays ?? null, kdDays: c?.kdDays ?? null, hasKd: c?.hasKd ?? false, fgUpdated: c?.updated ?? false,
      checklist: ckBy.get(v.vendor_id) ?? "PENDING",
    };
  });
  // Working day = the production plan has a requirement today (no plan on Sundays and holidays).
  const working = Number(planToday[0]?.n ?? 0) > 0;
  const critical = fuVendors.flatMap((v) => {
    const why: { issue: string; text: string }[] = [];
    if (LATE.includes(v.checklist)) why.push({ issue: "CHECKLIST", text: v.checklist === "MISSED" ? "Checklist not submitted" : "Checklist submitted after 10:31" });
    if (working && !v.fgUpdated) why.push({ issue: "DATA_PENDING", text: "FG stock not updated" });
    if (v.fgDays !== null && v.fgDays < LP_MIN_DAYS) why.push({ issue: "COVERAGE", text: `FG coverage D+${v.fgDays}` });
    if (v.hasKd && v.kdDays !== null && v.kdDays < KD_MIN_DAYS) why.push({ issue: "KD", text: `KD coverage ${v.kdDays} days` });
    return why.length ? [{ v, why }] : [];
  });
  const open = rows.filter((r) => r.status === "OPEN" || r.status === "IN_PROGRESS").length;

  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Follow-up" subtitle="Follow up critical vendors by e-mail: write the points and click Send e-mail." />
      <Note>Missed checklists already get the automatic 10:01 and 10:31 e-mails and alerts. Use this page when a vendor is in a critical situation: checklist or FG stock still not updated, or coverage below the norm (FG below D+{LP_MIN_DAYS}, KD below {KD_MIN_DAYS} days).</Note>
      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi label="Critical vendors today" value={critical.length} />
        <Kpi label="Open follow-ups" value={open} />
        <Kpi label="Resolved or closed" value={rows.length - open} />
      </div>
      <Card title={`Critical vendors – ${fmtDate(today)}`}>
        {critical.length === 0 ? (
          <div className="text-sm text-slate-500">{working ? "No vendor is in a critical situation right now." : "No daily updates are due today (Sunday or holiday)."}</div>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm" data-critical-list>
            {critical.map(({ v, why }) => (
              <li key={v.vendor_id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="w-56 font-medium text-slate-800">{v.vendor_code} · {v.vendor_name}</span>
                {why.map((w) => <Badge key={w.issue} tone="red">{w.text}</Badge>)}
                <Link className="ml-auto text-xs font-medium text-brand-600 hover:underline" href={"/mrp/followups" + qs({}, { vendor: v.vendor_code, category: why[0].issue }) + "#send"}>Write e-mail</Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div id="send">
        <Card title="Follow-up e-mail">
          <SendEmailForm key={`${code ?? ""}-${sp.category ?? ""}`} vendors={fuVendors} preset={{ vendor: code, category: sp.category }} day={fmtDate(today)} />
        </Card>
      </div>
      <FilterBar>
        <FilterField label="Vendor"><VendorSelect vendors={all.vendors} value={code} /></FilterField>
        <FilterField label="Status">
          <select name="status" defaultValue={status ?? ""} className={inputCls}><option value="">All</option>{["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"].map((x) => <option key={x} value={x}>{x.replace("_", " ").toLowerCase()}</option>)}</select>
        </FilterField>
      </FilterBar>
      <Card title="Follow-up history">
        <DataTable rows={rows} rowKey={(r) => r.followup_id} empty="No follow-ups." columns={[
          { key: "c", header: "Code", cell: (r) => <span className="font-mono text-xs">{r.followup_code}</span> },
          { key: "d", header: "Date", cell: (r) => fmtDate(r.followup_date) },
          { key: "v", header: "Vendor", cell: (r) => r.vendor.vendor_code },
          { key: "i", header: "Issue", cell: (r) => <div className="max-w-80 whitespace-normal"><Badge tone="blue">{issueLabel(r.issue_category)}</Badge> <span className="text-slate-700">{r.issue_description.split("\n")[0]}</span></div> },
          { key: "m", header: "E-mail", cell: (r) => <span className={`text-xs ${r.remarks?.startsWith("E-mail not sent") ? "text-red-700" : "text-slate-600"}`}>{r.remarks ?? (r.followup_type === "EMAIL" ? "e-mail" : r.followup_type.toLowerCase())}</span> },
          { key: "e", header: "Resolve by", cell: (r) => fmtDate(r.expected_resolution_date) },
          { key: "s", header: "Status", cell: (r) => <Badge tone={TONE[r.status]}>{r.status.replace("_", " ").toLowerCase()}</Badge> },
          { key: "u", header: "Update", cell: (r) => (
            <form action={updateFollowup} className="flex items-center gap-1">
              <input type="hidden" name="id" value={r.followup_id} />
              <select name="status" defaultValue={r.status} className="rounded border border-slate-300 px-1 py-0.5 text-xs">{["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"].map((x) => <option key={x} value={x}>{x.replace("_", " ").toLowerCase()}</option>)}</select>
              <input name="response" placeholder={r.vendor_response ?? "Vendor reply"} maxLength={1000} className="w-40 rounded border border-slate-300 px-1 py-0.5 text-xs" />
              <button className="rounded bg-slate-100 px-2 py-0.5 text-xs hover:bg-slate-200">Save</button>
            </form>
          ) },
        ]} />
      </Card>
    </div>
  );
}
