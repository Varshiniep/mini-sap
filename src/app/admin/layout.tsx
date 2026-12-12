import { requireRole } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { PortalShell } from "@/components/portal-shell";

export default async function Layout({ children }: LayoutProps<"/admin">) {
  const session = await requireRole("ADMIN");
  return <PortalShell portal={PORTALS.ADMIN} session={session}>{children}</PortalShell>;
}
