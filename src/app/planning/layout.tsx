import { requireRole } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { PortalShell } from "@/components/portal-shell";

export default async function Layout({ children }: LayoutProps<"/planning">) {
  const session = await requireRole("PLANNING");
  return <PortalShell portal={PORTALS.PLANNING} session={session}>{children}</PortalShell>;
}
