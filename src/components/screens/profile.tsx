import { prisma } from "@/lib/db";
import type { SessionPayload } from "@/lib/session";
import { PageHeader, Card, Field, Badge, statusTone } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { loadVendorProfile, VendorProfileView } from "@/components/screens/vendor-detail";
import { assignedVendorIds } from "@/lib/scope";
import { ChangePasswordForm } from "@/components/change-password-form";

export async function ProfileScreen({ session }: { session: SessionPayload }) {
  const user = await prisma.app_user.findUniqueOrThrow({ where: { user_id: session.userId } });
  const logins = await prisma.login_history.findMany({ where: { user_id: user.user_id }, orderBy: { attempted_at: "desc" }, take: 5 });
  const mrp = session.role === "MRP" ? await prisma.mrp.findUnique({ where: { user_id: user.user_id } }) : null;
  const vendorCount = mrp ? (await assignedVendorIds(mrp.mrp_id)).length : null;
  const vendorProfile = session.role === "VENDOR" && user.vendor_id ? await loadVendorProfile(user.vendor_id) : null;

  return (
    <div className="space-y-4">
      <PageHeader title="My Profile" subtitle="Master-data corrections follow the authorised process; contact your administrator." />
      <Card title="Account" actions={<Badge tone={statusTone(user.account_status)}>{user.account_status}</Badge>}>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="User ID">{user.login_id}</Field>
          <Field label="Name">{user.full_name}</Field>
          <Field label="Email">{user.email}</Field>
          <Field label="Phone">{user.phone}</Field>
          <Field label="Role">{session.role}</Field>
          <Field label="Last login">{fmtDateTime(user.last_login_at)}</Field>
          {mrp && <Field label="MRP ID">{mrp.mrp_code}</Field>}
          {mrp && <Field label="Department">{mrp.department}</Field>}
          {mrp && <Field label="Assigned vendors">{vendorCount}</Field>}
        </dl>
      </Card>
      <Card title="Change password">
        <ChangePasswordForm required={user.password_reset_required} />
      </Card>
      {vendorProfile && <VendorProfileView profile={vendorProfile} />}
      <Card title="Recent sign-ins">
        <ul className="space-y-1 text-sm text-slate-600">
          {logins.map((l) => (
            <li key={l.login_history_id}>
              {fmtDateTime(l.attempted_at)} · {l.is_success ? "Success" : `Failed (${l.failure_reason})`}
            </li>
          ))}
          {logins.length === 0 && <li className="text-slate-400">No sign-ins recorded.</li>}
        </ul>
      </Card>
    </div>
  );
}
