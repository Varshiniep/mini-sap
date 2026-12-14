import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { PORTALS, isPortalRole } from "@/lib/portals";
import { PageHeader, Card, Badge, DataTable, Note } from "@/components/ui";

export default async function Page() {
  await requireRole("ADMIN");
  const roles = await prisma.$queryRaw<{ role_id: string; role_code: string; role_name: string; portal_code: string | null; is_active: boolean; users: number }[]>`
    SELECT r.role_id, r.role_code, r.role_name, r.portal_code, r.is_active,
           (SELECT count(*) FROM security.user_role ur JOIN security.app_user u ON u.user_id = ur.user_id
             WHERE ur.role_id = r.role_id AND u.account_status = 'ACTIVE'
               AND CURRENT_DATE >= ur.effective_from AND (ur.effective_to IS NULL OR CURRENT_DATE <= ur.effective_to))::int AS users
    FROM security.role r WHERE r.role_code <> 'PLANNING' ORDER BY r.role_code`;
  return (
    <div className="space-y-4">
      <PageHeader title="Roles & Permission Management" subtitle="Each role opens one portal. Access is checked on every page and action, and data is filtered by role." />
      <Note>Vendors see only their own data. MRPs see only the vendors assigned to them (effective-dated). Chief MRP and Admin see all vendors. Roles are assigned to users in User Management.</Note>
      <DataTable rows={roles} rowKey={(r) => r.role_id} columns={[
        { key: "c", header: "Role", cell: (r) => <span className="font-mono text-xs">{r.role_code}</span> },
        { key: "n", header: "Name", cell: (r) => r.role_name },
        { key: "p", header: "Portal", cell: (r) => isPortalRole(r.role_code) ? PORTALS[r.role_code].title : r.portal_code },
        { key: "u", header: "Active users", align: "right", cell: (r) => r.users },
        { key: "s", header: "Status", cell: (r) => <Badge tone={r.is_active ? "green" : "grey"}>{r.is_active ? "active" : "inactive"}</Badge> },
      ]} />
      <div className="grid gap-4 lg:grid-cols-2">
        {roles.filter((r) => isPortalRole(r.role_code)).map((r) => {
          const p = PORTALS[r.role_code as keyof typeof PORTALS];
          return (
            <Card key={r.role_id} title={`${r.role_code}: screens`}>
              <ul className="grid gap-1 text-sm sm:grid-cols-2">
                {p.nav.map((n) => <li key={n.slug} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${n.ready ? "bg-emerald-500" : "bg-slate-300"}`} />{n.label}</li>)}
              </ul>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
