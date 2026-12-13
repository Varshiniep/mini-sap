import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { PageHeader, Card, FilterBar, FilterField, Pager, DataTable, Badge, inputCls } from "@/components/ui";
import { REPORT_TONE, SummaryView } from "@/components/screens/reports";
import { ManagementReportView } from "@/components/screens/management-report";
import { ExportButtons } from "@/components/export-buttons";
import type { ManagementReport } from "@/lib/chief-management";
import { fmtDate, fmtDateTime, pickDate, qs } from "@/lib/format";

const PAGE = 25;
const TYPES = ["MRP_DAILY", "VENDOR_COVERAGE_STATUS", "CONSOLIDATED", "MANAGEMENT_DAILY", "HEATMAP_SNAPSHOT", "PLAN_CHANGE", "CHECKLIST_HISTORY"];

export default async function Page({ searchParams }: PageProps<"/chief/archive">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const page = Math.max(1, Number(sp.page) || 1);
  const type = TYPES.includes(sp.type ?? "") ? sp.type : undefined;
  const from = sp.from ? pickDate(sp.from, "") : "";
  const to = sp.to ? pickDate(sp.to, "") : "";
  const mrps = await prisma.mrp.findMany({ orderBy: { mrp_code: "asc" } });
  const mrp = mrps.find((m) => m.mrp_code === sp.mrp);
  const where = {
    ...(type ? { report_type: type } : {}),
    ...(mrp ? { mrp_id: mrp.mrp_id } : {}),
    ...(from || to ? { report_date: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.report_snapshot.count({ where }),
    prisma.report_snapshot.findMany({ where, include: { mrp: true }, orderBy: [{ report_date: "desc" }, { report_code: "asc" }], skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  const open = sp.open ? await prisma.report_snapshot.findUnique({ where: { report_id: sp.open } }) : null;
  const prev = open && sp.compare && open.supersedes_report_id ? await prisma.report_snapshot.findUnique({ where: { report_id: open.supersedes_report_id } }) : null;
  const isMgmt = open?.report_type === "MANAGEMENT_DAILY";
  const view = (r: NonNullable<typeof open>) => (r.report_type === "MANAGEMENT_DAILY" ? <ManagementReportView r={r.report_data as ManagementReport} /> : <SummaryView data={r.report_data} />);
  return (
    <div className="space-y-4">
      <PageHeader title="Report History & Archive" subtitle="Every report version is kept; corrections add a new version. Open a report to view, print, download or compare it with its previous version." />
      <FilterBar>
        <FilterField label="Type"><select name="type" defaultValue={type ?? ""} className={inputCls}><option value="">All</option>{TYPES.map((t) => <option key={t} value={t}>{t.replaceAll("_", " ").toLowerCase()}</option>)}</select></FilterField>
        <FilterField label="MRP"><select name="mrp" defaultValue={mrp?.mrp_code ?? ""} className={inputCls}><option value="">All</option>{mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code}</option>)}</select></FilterField>
        <FilterField label="From"><input type="date" name="from" defaultValue={from} className={inputCls} /></FilterField>
        <FilterField label="To"><input type="date" name="to" defaultValue={to} className={inputCls} /></FilterField>
      </FilterBar>
      {open && (
        <Card title={`${open.report_code} · version ${open.version_no}`} actions={
          <span className="flex flex-wrap items-center gap-2">
            {open.supersedes_report_id && !sp.compare && <a className="text-sm text-brand-600 hover:underline" href={"/chief/archive" + qs(sp, { compare: "1" })}>Compare with previous version</a>}
            {sp.compare && <a className="text-sm text-brand-600 hover:underline" href={"/chief/archive" + qs(sp, { compare: undefined })}>Close comparison</a>}
            <ExportButtons csvHref={isMgmt ? `/chief/export${qs({ date: open.report_date.toISOString().slice(0, 10) }, { kind: "management", report: open.report_id })}` : `/chief/export${qs({ date: open.report_date.toISOString().slice(0, 10) }, { kind: "vendors", mrp: mrps.find((m) => m.mrp_id === open.mrp_id)?.mrp_code })}`} label={isMgmt ? "report" : "vendor table"}
              pdfHref={isMgmt ? `/chief/pdf?kind=management&report=${open.report_id}` : `/chief/pdf${qs({ date: open.report_date.toISOString().slice(0, 10) }, { kind: "mrp-daily", mrp: mrps.find((m) => m.mrp_id === open.mrp_id)?.mrp_code })}`} pdfLabel="Download PDF" />
          </span>
        }>
          {prev ? (
            <div data-archive-compare className="grid gap-4 xl:grid-cols-2">
              <div><h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">{prev.report_code} (version {prev.version_no}, {fmtDateTime(prev.submitted_at ?? prev.generated_at)})</h3>{view(prev)}</div>
              <div><h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">{open.report_code} (version {open.version_no}, {fmtDateTime(open.submitted_at ?? open.generated_at)})</h3>{view(open)}</div>
            </div>
          ) : view(open)}
        </Card>
      )}
      <DataTable rows={rows} rowKey={(r) => r.report_id} empty="No reports." columns={[
        { key: "c", header: "Report", cell: (r) => <a className="font-mono text-xs text-brand-600 hover:underline" href={"/chief/archive" + qs(sp, { open: r.report_id, compare: undefined })}>{r.report_code}</a> },
        { key: "t", header: "Type", cell: (r) => r.report_type.replaceAll("_", " ").toLowerCase() },
        { key: "d", header: "Date", cell: (r) => fmtDate(r.report_date) },
        { key: "m", header: "MRP", cell: (r) => r.mrp?.mrp_code },
        { key: "v", header: "Ver.", align: "right", cell: (r) => r.version_no },
        { key: "s", header: "Status", cell: (r) => <Badge tone={REPORT_TONE[r.status] ?? "grey"}>{r.status.replaceAll("_", " ").toLowerCase()}</Badge> },
        { key: "sub", header: "Submitted", cell: (r) => fmtDateTime(r.submitted_at) },
        { key: "rev", header: "Reviewed", cell: (r) => fmtDateTime(r.reviewed_at) },
      ]} />
      <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/chief/archive" + qs(sp, { page: p, open: undefined, compare: undefined })} />
    </div>
  );
}
