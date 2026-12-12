import { requireRole } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { PortalShell } from "@/components/portal-shell";

export default async function Layout({ children }: LayoutProps<"/mrp">) {
  const session = await requireRole("MRP");
  return <PortalShell portal={PORTALS.MRP} session={session}>{children}</PortalShell>;
}
