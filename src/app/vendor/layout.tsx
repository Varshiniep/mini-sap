import { requireRole } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { PortalShell } from "@/components/portal-shell";

export default async function Layout({ children }: LayoutProps<"/vendor">) {
  const session = await requireRole("VENDOR");
  return <PortalShell portal={PORTALS.VENDOR} session={session}>{children}</PortalShell>;
}
