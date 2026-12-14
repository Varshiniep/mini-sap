import type { ReactNode } from "react";
import { Sidebar } from "@/components/sidebar";
import { LiveClock } from "@/components/live-clock";
import { logout } from "@/lib/auth-actions";
import { prisma } from "@/lib/db";
import { ensureChecklistJob } from "@/lib/checklist-lazy";
import type { Portal } from "@/lib/portals";
import type { SessionPayload } from "@/lib/session";

const ROLE_LABEL: Record<string, string> = {
  VENDOR: "Vendor",
  MRP: "MRP",
  CHIEF_MRP: "Chief MRP",
  ADMIN: "Admin",
};

export async function PortalShell({ portal, session, children }: { portal: Portal; session: SessionPayload; children: ReactNode }) {
  await ensureChecklistJob();
  const unread = await prisma.notification.count({ where: { user_id: session.userId, read_at: null } });
  return (
    <div className="flex min-h-screen">
      <Sidebar base={portal.base} title={portal.title} nav={portal.nav} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-6">
          <div className="text-sm text-slate-500">{portal.title}</div>
          <div className="flex items-center gap-4 text-sm">
            <LiveClock />
            <span className="text-slate-500" title="Unread notifications">
              Notifications <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{unread}</span>
            </span>
            <span className="text-slate-700">
              <span className="font-medium">{session.fullName.replace(/\s*\(vendor user\)\s*$/i, "")}</span>
              <span className="ml-2 text-xs text-slate-400">{session.loginId} · {ROLE_LABEL[session.role]}</span>
            </span>
            <form action={logout}>
              <button className="rounded-md border border-slate-200 px-3 py-1 text-slate-600 hover:bg-slate-50">Log out</button>
            </form>
          </div>
        </header>
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
