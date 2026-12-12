import { requireRole } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { PortalShell } from "@/components/portal-shell";

export default async function Layout({ children }: LayoutProps<"/chief">) {
  const session = await requireRole("CHIEF_MRP");
  return <PortalShell portal={PORTALS.CHIEF_MRP} session={session}>{children}</PortalShell>;
}
