import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { DataTable, PageHeader, Badge, statusTone, Pager, Card } from "@/components/ui";
import { fmtDate, fmtDateTime, qs } from "@/lib/format";
import { createUser } from "../actions";
import { Flash, In, fieldCls, btnCls } from "../form-bits";

const PAGE = 25;

export default async function Page({ searchParams }: PageProps<"/admin/users">) {
  await requireRole("ADMIN");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const page = Math.max(1, Number(sp.page) || 1);
  const today = new Date();
  const where = {
    ...(sp.q ? { OR: [{ login_id: { contains: sp.q, mode: "insensitive" as const } }, { full_name: { contains: sp.q, mode: "insensitive" as const } }] } : {}),
    ...(sp.status ? { account_status: sp.status } : {}),
    ...(sp.role ? { user_role_user_role_user_idToapp_user: { some: { role: { role_code: sp.role }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] } } } : {}),
  };
  const [total, users, vendors, minLen] = await Promise.all([
    prisma.app_user.count({ where }),
    prisma.app_user.findMany({
      where,
      include: { user_role_user_role_user_idToapp_user: { where: { OR: [{ effective_to: null }, { effective_to: { gte: today } }] }, include: { role: true } }, vendor: { select: { vendor_code: true } } },
      orderBy: { login_id: "asc" }, skip: (page - 1) * PAGE, take: PAGE,
    }),
    prisma.vendor.findMany({ select: { vendor_code: true, vendor_name: true }, orderBy: { vendor_code: "asc" } }),
    getSetting("password.min_length", 8),
  ]);
  return (
    <div className="space-y-4">
      <PageHeader title="User Management" subtitle="Create sign-ins, edit details, lock or unlock, activate or deactivate, reset passwords and change roles. Every change is written to the audit log." />
      <Flash sp={sp} />
      <details className="rounded-lg border border-slate-200 bg-white" open={!!sp.err}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">+ Create user</summary>
        <form action={createUser} className="grid gap-3 border-t border-slate-100 p-4 sm:grid-cols-3">
          <In label="User ID"><input name="login_id" required maxLength={30} placeholder="e.g. CHIEF02" className={fieldCls} /></In>
          <In label="Full name"><input name="full_name" required maxLength={150} className={fieldCls} /></In>
          <In label="Role">
            <select name="role" required defaultValue="" className={fieldCls}>
              <option value="" disabled>Choose…</option>
              <option value="VENDOR">Vendor</option>
              <option value="CHIEF_MRP">Chief MRP</option>
              <option value="ADMIN">Admin</option>
            </select>
          </In>
          <In label="Email"><input name="email" type="email" maxLength={150} className={fieldCls} /></In>
          <In label="Phone"><input name="phone" maxLength={30} className={fieldCls} /></In>
          <In label="Vendor (vendor logins only)">
            <select name="vendor_code" defaultValue="" className={fieldCls}>
              <option value="">—</option>
              {vendors.map((v) => <option key={v.vendor_code} value={v.vendor_code}>{v.vendor_code} · {v.vendor_name}</option>)}
            </select>
          </In>
          <In label="Temporary password" hint={`At least ${minLen} characters with letters and numbers. The user changes it after the first sign-in.`}>
            <input name="password" type="password" required autoComplete="new-password" className={fieldCls} />
          </In>
          <div className="flex items-end sm:col-span-2"><p className="text-xs text-slate-500">MRP accounts are created in <Link href="/admin/mrps" className="text-brand-700 underline">MRP Management</Link>, because they also need an MRP record and vendors.</p></div>
          <div className="sm:col-span-3"><button className={btnCls}>Create user</button></div>
        </form>
      </details>
      <Card>
        <form className="mb-3 flex flex-wrap gap-2">
          <input name="q" defaultValue={sp.q} placeholder="Search user ID or name" className="w-64 rounded-md border border-slate-300 px-3 py-1.5 text-sm" />
          <select name="role" defaultValue={sp.role ?? ""} className="rounded-md border border-slate-300 px-2 py-1.5 text-sm">
            <option value="">All roles</option>
            {["VENDOR", "MRP", "CHIEF_MRP", "ADMIN"].map((r) => <option key={r} value={r}>{r.replace("_", " ")}</option>)}
          </select>
          <select name="status" defaultValue={sp.status ?? ""} className="rounded-md border border-slate-300 px-2 py-1.5 text-sm">
            <option value="">All statuses</option>
            {["ACTIVE", "INACTIVE", "LOCKED"].map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <button className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm">Filter</button>
        </form>
        <DataTable rows={users} rowKey={(u) => u.user_id} columns={[
          { key: "id", header: "User ID", cell: (u) => <Link href={`/admin/users/${u.login_id}`} className="font-medium text-brand-700 hover:underline">{u.login_id}</Link> },
          { key: "n", header: "Full name", cell: (u) => u.full_name },
          { key: "e", header: "Email", cell: (u) => u.email ?? "" },
          { key: "r", header: "Role", cell: (u) => u.user_role_user_role_user_idToapp_user.map((r) => r.role.role_code.replace("_", " ")).join(", ") || <Badge tone="yellow">no role</Badge> },
          { key: "v", header: "Vendor", cell: (u) => u.vendor?.vendor_code ?? "" },
          { key: "s", header: "Status", cell: (u) => <Badge tone={statusTone(u.account_status)}>{u.account_status}</Badge> },
          { key: "c", header: "Created", cell: (u) => fmtDate(u.created_at) },
          { key: "l", header: "Last login", cell: (u) => fmtDateTime(u.last_login_at) },
          { key: "p", header: "Password", cell: (u) => u.password_reset_required ? <Badge tone="yellow">change due</Badge> : "" },
          { key: "a", header: "", cell: (u) => <Link href={`/admin/users/${u.login_id}`} className="text-xs text-brand-700 hover:underline">Manage</Link> },
        ]} />
        <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/admin/users" + qs({ q: sp.q, role: sp.role, status: sp.status }, { page: p })} />
      </Card>
    </div>
  );
}
