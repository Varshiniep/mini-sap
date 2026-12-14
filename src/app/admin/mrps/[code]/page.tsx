import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, Badge, DataTable, Field, statusTone } from "@/components/ui";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { updateMrp, setMrpActive, moveVendors, assignVendors } from "../../actions";
import { Flash, In, fieldCls, btnCls, btnDanger } from "../../form-bits";

export default async function Page({ params, searchParams }: PageProps<"/admin/mrps/[code]">) {
  await requireRole("ADMIN");
  const { code } = await params;
  const sp = (await searchParams) as Record<string, string | undefined>;
  const m = await prisma.mrp.findUnique({ where: { mrp_code: decodeURIComponent(code) }, include: { app_user: true, mrp: { select: { mrp_code: true, mrp_name: true } } } });
  if (!m) notFound();
  const today = new Date(businessToday() + "T00:00:00Z");
  const live = { status: "ACTIVE", effective_from: { lte: today }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] };
  const [assignments, others, history, allVendors, taken] = await Promise.all([
    prisma.mrp_vendor_assignment.findMany({ where: { mrp_id: m.mrp_id, ...live }, include: { vendor: { select: { vendor_code: true, vendor_name: true, district: true } } }, orderBy: { vendor: { vendor_code: "asc" } } }),
    prisma.mrp.findMany({ where: { is_active: true, mrp_id: { not: m.mrp_id } }, orderBy: { mrp_code: "asc" } }),
    prisma.mrp_vendor_assignment.findMany({ where: { mrp_id: m.mrp_id, NOT: live }, include: { vendor: { select: { vendor_code: true } } }, orderBy: { created_at: "desc" }, take: 20 }),
    prisma.vendor.findMany({ select: { vendor_id: true, vendor_code: true, vendor_name: true }, orderBy: { vendor_code: "asc" } }),
    prisma.mrp_vendor_assignment.findMany({ where: { status: "ACTIVE", OR: [{ effective_to: null }, { effective_to: { gte: today } }] }, select: { vendor_id: true } }),
  ]);
  const takenIds = new Set(taken.map((t) => t.vendor_id));
  const free = allVendors.filter((v) => !takenIds.has(v.vendor_id));
  const u = m.app_user;
  return (
    <div className="space-y-4">
      <PageHeader title={`${m.mrp_code} · ${m.mrp_name}`} subtitle={<Link href="/admin/mrps" className="text-brand-700 hover:underline">← All MRPs</Link>} actions={<Badge tone={m.is_active ? "green" : "grey"}>{m.is_active ? "ACTIVE" : "INACTIVE"}</Badge>} />
      <Flash sp={sp} />
      <Card title="MRP account">
        <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Sign-in"><Link href={`/admin/users/${u.login_id}`} className="text-brand-700 underline">{u.login_id}</Link> <Badge tone={statusTone(u.account_status)}>{u.account_status}</Badge></Field>
          <Field label="Department">{m.department}</Field>
          <Field label="Assigned vendors">{assignments.length}</Field>
          <Field label="Created">{fmtDate(m.created_at)}</Field>
          <Field label="Last login">{fmtDateTime(u.last_login_at)}</Field>
          <Field label="Handover">{m.handover_status === "NONE" ? "None" : `${m.handover_status.replace("_", " ").toLowerCase()}${m.mrp ? ` to ${m.mrp.mrp_code} ${m.mrp.mrp_name}` : ""}`}</Field>
        </dl>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Edit details">
          <form action={updateMrp} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="mrp_id" value={m.mrp_id} />
            <In label="MRP name"><input name="full_name" required defaultValue={m.mrp_name} maxLength={150} className={fieldCls} /></In>
            <In label="Department"><input name="department" required defaultValue={m.department} maxLength={100} className={fieldCls} /></In>
            <In label="Email"><input name="email" type="email" defaultValue={u.email ?? ""} maxLength={150} className={fieldCls} /></In>
            <In label="Phone"><input name="phone" defaultValue={u.phone ?? ""} maxLength={30} className={fieldCls} /></In>
            <div><button className={btnCls}>Save details</button></div>
          </form>
        </Card>
        <Card title="Hand over and status">
          {assignments.length > 0 && (
            <form action={moveVendors} className="mb-4 grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="from_mrp_id" value={m.mrp_id} />
              <input type="hidden" name="mode" value="handover" />
              <In label="Hand over all vendors to">
                <select name="to_mrp_id" required defaultValue="" className={fieldCls}>
                  <option value="" disabled>Choose MRP…</option>
                  {others.map((o) => <option key={o.mrp_id} value={o.mrp_id}>{o.mrp_code} · {o.mrp_name}</option>)}
                </select>
              </In>
              <In label="Reason"><input name="reason" required maxLength={300} placeholder="e.g. Transfer, long leave" className={fieldCls} /></In>
              <div className="sm:col-span-2"><button className={btnCls}>Hand over all {assignments.length} vendors</button></div>
            </form>
          )}
          <form action={setMrpActive} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="mrp_id" value={m.mrp_id} />
            {m.is_active
              ? <button name="active" value="0" className={btnDanger}>Deactivate MRP</button>
              : <button name="active" value="1" className={btnCls}>Activate MRP</button>}
            <span className="text-xs text-slate-500">{m.is_active ? "Hand over every vendor first. Deactivating also disables the sign-in." : "Activating also re-enables the sign-in."}</span>
          </form>
        </Card>
      </div>

      <Card title={`Assigned vendors (${assignments.length})`}>
        {assignments.length === 0 ? <p className="text-sm text-slate-500">No vendors are assigned to this MRP.</p> : (
          <form action={moveVendors} className="space-y-3">
            <input type="hidden" name="from_mrp_id" value={m.mrp_id} />
            <div className="max-h-96 overflow-y-auto rounded border border-slate-200">
              <table className="min-w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="w-10 px-3 py-2"></th><th className="px-3 py-2">Vendor</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">District</th><th className="px-3 py-2">Since</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {assignments.map((a) => (
                    <tr key={a.assignment_id}>
                      <td className="px-3 py-1.5"><input type="checkbox" name="vendor_id" value={a.vendor_id} aria-label={`Move ${a.vendor.vendor_code}`} /></td>
                      <td className="px-3 py-1.5 font-medium">{a.vendor.vendor_code}</td>
                      <td className="px-3 py-1.5">{a.vendor.vendor_name}</td>
                      <td className="px-3 py-1.5 text-slate-500">{a.vendor.district}</td>
                      <td className="px-3 py-1.5 text-slate-500">{fmtDate(a.effective_from)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <In label="Move ticked vendors to">
                <select name="to_mrp_id" required defaultValue="" className={fieldCls}>
                  <option value="" disabled>Choose MRP…</option>
                  {others.map((o) => <option key={o.mrp_id} value={o.mrp_id}>{o.mrp_code} · {o.mrp_name}</option>)}
                </select>
              </In>
              <In label="Reason"><input name="reason" required maxLength={300} placeholder="e.g. Workload balancing" className={fieldCls} /></In>
              <div className="flex items-end"><button className={btnCls}>Move ticked vendors</button></div>
            </div>
            <p className="text-xs text-slate-500">Moves take effect today. The old assignment ends yesterday, so past reports stay with this MRP.</p>
          </form>
        )}
      </Card>

      {free.length > 0 && m.is_active && (
        <Card title={`Vendors without an MRP (${free.length})`}>
          <form action={assignVendors} className="space-y-3">
            <input type="hidden" name="mrp_id" value={m.mrp_id} />
            <div className="grid max-h-60 gap-1 overflow-y-auto sm:grid-cols-3">
              {free.map((v) => (
                <label key={v.vendor_id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="vendor_id" value={v.vendor_id} />{v.vendor_code} · {v.vendor_name}</label>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <In label="Reason"><input name="reason" maxLength={300} placeholder="New assignment" className={fieldCls} /></In>
              <button className={btnCls}>Assign ticked vendors to {m.mrp_code}</button>
            </div>
          </form>
        </Card>
      )}

      <Card title="Assignment history">
        <DataTable rows={history} rowKey={(a) => a.assignment_id} empty="No ended assignments." columns={[
          { key: "v", header: "Vendor", cell: (a) => a.vendor.vendor_code },
          { key: "f", header: "From", cell: (a) => fmtDate(a.effective_from) },
          { key: "t", header: "To", cell: (a) => a.effective_to ? fmtDate(a.effective_to) : "" },
          { key: "s", header: "Status", cell: (a) => a.status },
          { key: "r", header: "Reason", cell: (a) => <span className="whitespace-normal">{a.reason}</span> },
        ]} />
      </Card>
    </div>
  );
}
