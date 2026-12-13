import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { DataTable, PageHeader, Pager, Badge } from "@/components/ui";
import { MODULES, MODULE_LABEL } from "@/components/screens/compliance";
import { fmtDate, fmtDateTime, qs } from "@/lib/format";
import { AlertsHistoryTabs } from "../alerts/tabs";

const PAGE = 40;

export default async function Page({ searchParams }: PageProps<"/vendor/history">) {
  const s = await requireRole("VENDOR");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const page = Math.max(1, Number(sp.page) || 1);
  const where = {
    vendor_id: s.vendorId!,
    ...(sp.module && [...MODULES, "MAT_REQ_PLAN"].includes(sp.module) ? { module_code: sp.module } : {}),
    ...(sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? { reporting_date: new Date(sp.date) } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.vendor_submission.count({ where }),
    prisma.vendor_submission.findMany({ where, include: { app_user: true }, orderBy: [{ submitted_at: "desc" }], skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return (
    <div>
      <AlertsHistoryTabs active="history" />
      <PageHeader title="Submission History" subtitle="Every submission is kept. A new update adds a version; nothing is replaced." />
      <form className="mb-3 flex gap-2 text-sm">
        <select name="module" defaultValue={sp.module ?? ""} className="rounded-md border border-slate-300 px-2 py-1.5">
          <option value="">All modules</option>{[...MODULES, "MAT_REQ_PLAN"].map((m) => <option key={m} value={m}>{MODULE_LABEL[m]}</option>)}
        </select>
        <input type="date" name="date" defaultValue={sp.date ?? ""} className="rounded-md border border-slate-300 px-2 py-1.5" />
        <button className="rounded-md bg-brand-600 px-3 py-1.5 text-white">Filter</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.submission_id} columns={[
        { key: "d", header: "Reporting date", cell: (r) => fmtDate(r.reporting_date) },
        { key: "m", header: "Module", cell: (r) => <Link className="text-brand-600 hover:underline" href={`/vendor/history/${r.submission_id}`}>{MODULE_LABEL[r.module_code]}</Link> },
        { key: "v", header: "Version", align: "right", cell: (r) => r.version_no },
        { key: "t", header: "Submitted", cell: (r) => fmtDateTime(r.submitted_at) },
        { key: "b", header: "By", cell: (r) => r.app_user?.login_id ?? "" },
        { key: "s", header: "Validation", cell: (r) => <Badge tone={r.status === "REJECTED" ? "red" : "green"}>{r.status.toLowerCase()}</Badge> },
        { key: "l", header: "Late", cell: (r) => r.is_late ? <span title={r.delay_reason ?? ""}><Badge tone="yellow">late</Badge> {r.delay_reason}</span> : "" },
        { key: "r", header: "Remarks", cell: (r) => r.remarks ?? "" },
      ]} />
      <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/vendor/history" + qs({ module: sp.module, date: sp.date }, { page: p })} />
    </div>
  );
}
