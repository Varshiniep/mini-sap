import { requireRole } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { PortalShell } from "@/components/portal-shell";
import { vendorHasKd } from "@/lib/kd-subparts";

export default async function Layout({ children }: LayoutProps<"/vendor">) {
  const session = await requireRole("VENDOR");
  // KD Part Stock Availability is only for vendors that supply KD parts.
  const hasKd = await vendorHasKd(session.vendorId!);
  const portal = hasKd ? PORTALS.VENDOR : { ...PORTALS.VENDOR, nav: PORTALS.VENDOR.nav.filter((n) => n.slug !== "kd-stock") };
  return <PortalShell portal={portal} session={session}>{children}</PortalShell>;
}
