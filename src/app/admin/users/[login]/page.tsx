import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { PageHeader, Card, Badge, statusTone, DataTable, Field } from "@/components/ui";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { updateUser, setUserStatus, resetPassword, changeRole } from "../../actions";
import { Flash, In, fieldCls, btnCls, btnGhost, btnDanger } from "../../form-bits";

export default async function Page({ params, searchParams }: PageProps<"/admin/users/[login]">) {
  const s = await requireRole("ADMIN");
  const { login } = await params;
  const sp = (await searchParams) as Record<string, string | undefined>;
  const u = await prisma.app_user.findUnique({
    where: { login_id: decodeURIComponent(login) },
    include: { user_role_user_role_user_idToapp_user: { include: { role: true }, orderBy: { effective_from: "desc" } }, vendor: { select: { vendor_code: true, vendor_name: true } } },
  });
  if (!u) notFound();
  const today = new Date();
  const roles = u.user_role_user_role_user_idToapp_user;
  const active = roles.filter((r) => r.effective_from <= today && (!r.effective_to || r.effective_to >= new Date(today.toDateString())));
  const isMrp = active.some((r) => r.role.role_code === "MRP");
  const self = u.user_id === s.userId;
  const [vendors, mrp, logins, events, minLen] = await Promise.all([
    prisma.vendor.findMany({ select: { vendor_code: true, vendor_name: true }, orderBy: { vendor_code: "asc" } }),
    isMrp ? prisma.mrp.findUnique({ where: { user_id: u.user_id } }) : null,
    prisma.login_history.findMany({ where: { user_id: u.user_id }, orderBy: { attempted_at: "desc" }, take: 10 }),
    prisma.audit_log.findMany({ where: { entity_id: u.user_id }, orderBy: { occurred_at: "desc" }, take: 10 }),
    getSetting("password.min_length", 8),
  ]);
  const status = u.account_status;
  return (
    <div className="space-y-4">
      <PageHeader title={`${u.login_id} · ${u.full_name}`} subtitle={<Link href="/admin/users" className="text-brand-700 hover:underline">← All users</Link>} actions={<Badge tone={statusTone(status)}>{status}</Badge>} />
      <Flash sp={sp} />
      <Card title="Account">
        <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Role">{active.map((r) => r.role.role_name).join(", ") || "No active role"}</Field>
          <Field label="Vendor">{u.vendor ? `${u.vendor.vendor_code} · ${u.vendor.vendor_name}` : null}</Field>
          <Field label="Created">{fmtDate(u.created_at)}</Field>
          <Field label="Last login">{fmtDateTime(u.last_login_at)}</Field>
          <Field label="Failed sign-ins">{u.failed_login_count}</Field>
          <Field label="Password">{u.password_reset_required ? "Change due at next sign-in" : "Set by user"}</Field>
        </dl>
        {mrp && <p className="mt-3 text-sm text-slate-600">This is the sign-in of MRP <Link href={`/admin/mrps/${mrp.mrp_code}`} className="text-brand-700 underline">{mrp.mrp_code}</Link>. Vendor handover and deactivation are done in MRP Management.</p>}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Edit details">
          <form action={updateUser} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="user_id" value={u.user_id} />
            <In label="Full name" wide><input name="full_name" required defaultValue={u.full_name} maxLength={150} className={fieldCls} /></In>
            <In label="Email"><input name="email" type="email" defaultValue={u.email ?? ""} maxLength={150} className={fieldCls} /></In>
            <In label="Phone"><input name="phone" defaultValue={u.phone ?? ""} maxLength={30} className={fieldCls} /></In>
            <div><button className={btnCls}>Save details</button></div>
          </form>
        </Card>

        <Card title="Account status">
          {self ? <p className="text-sm text-slate-500">This is your own account. Another administrator must lock or deactivate it.</p> : (
            <form action={setUserStatus} className="space-y-3">
              <input type="hidden" name="user_id" value={u.user_id} />
              <In label="Reason (kept in the audit log)"><input name="reason" maxLength={300} className={fieldCls} /></In>
              <div className="flex flex-wrap gap-2">
                {status === "LOCKED" && <button name="op" value="UNLOCK" className={btnCls}>Unlock</button>}
                {status === "ACTIVE" && <button name="op" value="LOCK" className={btnGhost}>Lock</button>}
                {status !== "INACTIVE" && <button name="op" value="DEACTIVATE" className={btnDanger}>Deactivate</button>}
                {status === "INACTIVE" && <button name="op" value="ACTIVATE" className={btnCls}>Activate</button>}
              </div>
              <p className="text-xs text-slate-500">Locked and inactive accounts cannot sign in. Unlocking also clears the failed sign-in count.</p>
            </form>
          )}
        </Card>

        <Card title="Reset password">
          <form action={resetPassword} className="space-y-3">
            <input type="hidden" name="user_id" value={u.user_id} />
            <In label="Temporary password" hint={`At least ${minLen} characters with letters and numbers. Share it with the user directly; they must change it after signing in.`}>
              <input name="password" type="password" required autoComplete="new-password" className={fieldCls} />
            </In>
            <button className={btnCls}>Set temporary password</button>
          </form>
        </Card>

        <Card title="Role">
          {self || isMrp ? <p className="text-sm text-slate-500">{self ? "You cannot change your own role." : "MRP roles are managed in MRP Management."}</p> : (
            <form action={changeRole} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="user_id" value={u.user_id} />
              <In label="New role">
                <select name="role" defaultValue={active[0]?.role.role_code ?? ""} className={fieldCls}>
                  <option value="VENDOR">Vendor</option>
                  <option value="CHIEF_MRP">Chief MRP</option>
                  <option value="ADMIN">Admin</option>
                </select>
              </In>
              <In label="Vendor (vendor role only)">
                <select name="vendor_code" defaultValue={u.vendor?.vendor_code ?? ""} className={fieldCls}>
                  <option value="">—</option>
                  {vendors.map((v) => <option key={v.vendor_code} value={v.vendor_code}>{v.vendor_code} · {v.vendor_name}</option>)}
                </select>
              </In>
              <div><button className={btnCls}>Change role</button></div>
            </form>
          )}
          <div className="mt-4">
            <DataTable rows={roles} rowKey={(r) => r.user_role_id} columns={[
              { key: "r", header: "Role history", cell: (r) => r.role.role_name },
              { key: "f", header: "From", cell: (r) => fmtDate(r.effective_from) },
              { key: "t", header: "To", cell: (r) => r.effective_to ? fmtDate(r.effective_to) : "open" },
            ]} />
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Recent sign-ins">
          <DataTable rows={logins} rowKey={(l) => l.login_history_id} empty="No sign-ins yet." columns={[
            { key: "t", header: "Time", cell: (l) => fmtDateTime(l.attempted_at) },
            { key: "r", header: "Result", cell: (l) => l.is_success ? <Badge tone="green">success</Badge> : <Badge tone="red">{l.failure_reason?.toLowerCase().replaceAll("_", " ")}</Badge> },
          ]} />
        </Card>
        <Card title="Changes to this account">
          <DataTable rows={events} rowKey={(a) => String(a.audit_id)} empty="No changes recorded." columns={[
            { key: "t", header: "Time", cell: (a) => fmtDateTime(a.occurred_at) },
            { key: "a", header: "Action", cell: (a) => a.action.replaceAll("_", " ").toLowerCase() },
            { key: "r", header: "Reason", cell: (a) => <span className="whitespace-normal">{a.reason}</span> },
          ]} />
        </Card>
      </div>
    </div>
  );
}
