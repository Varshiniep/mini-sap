import { notFound } from "next/navigation";
import { PORTALS, type PortalRole } from "@/lib/portals";
import { PageHeader, Card } from "@/components/ui";

const PHASE_NAMES: Record<number, string> = {
  2: "Master data",
  3: "Production plan",
  4: "Vendor Portal",
  5: "MRP Portal",
  6: "Automation (checklist escalation, calculation engine)",
  7: "Chief MRP Portal",
  8: "Power BI",
  9: "Admin Portal",
};

/** Shown for sidebar screens that a later build phase will deliver. */
export function PlannedScreen({ role, slug }: { role: PortalRole; slug: string[] }) {
  const item = PORTALS[role].nav.find((n) => n.slug === slug.join("/"));
  if (!item) notFound();
  return (
    <div>
      <PageHeader title={item.label} />
      <Card>
        <p className="text-sm text-slate-600">
          This screen is scheduled for <span className="font-semibold">phase {item.phase}</span> ({PHASE_NAMES[item.phase]}) of the build plan.
          The data it needs is already in the V5.1 database.
        </p>
      </Card>
    </div>
  );
}
