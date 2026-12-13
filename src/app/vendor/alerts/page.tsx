import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { PageHeader, Badge, Pager } from "@/components/ui";
import { fmtDateTime, qs } from "@/lib/format";
import { markRead } from "./actions";
import { AlertsHistoryTabs } from "./tabs";

const PAGE = 30;
const TYPE_LABEL: Record<string, string> = { STAGE1_ALERT: "Stage 1 alert", STAGE2_ESCALATION: "Stage 2 escalation" };

export default async function Page({ searchParams }: PageProps<"/vendor/alerts">) {
  const s = await requireRole("VENDOR");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const page = Math.max(1, Number(sp.page) || 1);
  const where = { user_id: s.userId, ...(sp.unread ? { read_at: null } : {}) };
  const [total, unread, items] = await Promise.all([
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { user_id: s.userId, read_at: null } }),
    prisma.notification.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return (
    <div className="space-y-4">
      <AlertsHistoryTabs active="alerts" />
      <PageHeader title="Alerts & Notifications" subtitle={`${unread} unread · daily checklist reminders are sent to your e-mail at 10:01 and 10:31 IST`} actions={
        <form action={markRead}><input type="hidden" name="id" value="all" /><button className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm hover:bg-slate-50">Mark all read</button></form>
      } />
      <div className="flex gap-2 text-sm">
        <Link href="/vendor/alerts" className={!sp.unread ? "font-semibold text-brand-600" : "text-slate-500"}>All</Link>
        <Link href="/vendor/alerts?unread=1" className={sp.unread ? "font-semibold text-brand-600" : "text-slate-500"}>Unread</Link>
      </div>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
        {items.length === 0 && <li className="p-6 text-center text-sm text-slate-400">No notifications.</li>}
        {items.map((n) => (
          <li key={n.notification_id} className={`flex items-start justify-between gap-4 p-4 ${n.read_at ? "" : "bg-brand-50/40"}`}>
            <div>
              <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
                {!n.read_at && <span className="h-2 w-2 rounded-full bg-brand-600" />}
                {n.title}
                <Badge tone={n.notification_type === "STAGE2_ESCALATION" ? "red" : n.notification_type === "STAGE1_ALERT" ? "yellow" : "blue"}>{TYPE_LABEL[n.notification_type] ?? n.notification_type.toLowerCase()}</Badge>
              </div>
              {n.message && <div className="mt-1 text-sm text-slate-600">{n.message}</div>}
              <div className="mt-1 text-xs text-slate-400">{fmtDateTime(n.created_at)}{n.read_at && ` · read ${fmtDateTime(n.read_at)}`}</div>
            </div>
            {!n.read_at && <form action={markRead}><input type="hidden" name="id" value={n.notification_id} /><button className="text-xs text-brand-600 hover:underline">Mark read</button></form>}
          </li>
        ))}
      </ul>
      <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/vendor/alerts" + qs({ unread: sp.unread }, { page: p })} />
    </div>
  );
}
