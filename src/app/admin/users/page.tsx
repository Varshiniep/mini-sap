import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { DataTable, PageHeader, Badge, statusTone, Pager } from "@/components/ui";
import { fmtDate, fmtDateTime, qs } from "@/lib/format";

const PAGE = 25;

export default async function Page({ searchParams }: PageProps<"/admin/users">) {
  await requireRole("ADMIN");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const page = Math.max(1, Number(sp.page) || 1);
  const where = sp.q ? { OR: [{ login_id: { contains: sp.q, mode: "insensitive" as const } }, { full_name: { contains: sp.q, mode: "insensitive" as const } }] } : {};
  const [total, users] = await Promise.all([
    prisma.app_user.count({ where }),
    prisma.app_user.findMany({ where, include: { user_role_user_role_user_idToapp_user: { include: { role: true } } }, orderBy: { login_id: "asc" }, skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return (
    <div>
      <PageHeader title="User Management" subtitle="Create, edit, lock/unlock and password reset arrive in phase 9." />
      <form className="mb-3"><input name="q" defaultValue={sp.q} placeholder="Search user ID or name" className="w-72 rounded-md border border-slate-300 px-3 py-1.5 text-sm" /></form>
      <DataTable rows={users} rowKey={(u) => u.user_id} columns={[
        { key: "id", header: "User ID", cell: (u) => u.login_id },
        { key: "n", header: "Full name", cell: (u) => u.full_name },
        { key: "e", header: "Email", cell: (u) => u.email ?? "" },
        { key: "r", header: "Role", cell: (u) => u.user_role_user_role_user_idToapp_user.map((r) => r.role.role_code).join(", ") },
        { key: "s", header: "Status", cell: (u) => <Badge tone={statusTone(u.account_status)}>{u.account_status}</Badge> },
        { key: "c", header: "Created", cell: (u) => fmtDate(u.created_at) },
        { key: "l", header: "Last login", cell: (u) => fmtDateTime(u.last_login_at) },
        { key: "p", header: "Password reset", cell: (u) => u.password_reset_required ? "Required" : "" },
      ]} />
      <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/admin/users" + qs({ q: sp.q }, { page: p })} />
    </div>
  );
}
