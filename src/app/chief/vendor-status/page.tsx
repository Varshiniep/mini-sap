import { requireRole } from "@/lib/dal";
import { PageHeader } from "@/components/ui";
import { VendorStatusTable } from "@/components/screens/vendor-list";

/** All vendors with today's update status (FG stock, FG coverage, L2, KD, checklist): Chief MRP only. */
export default async function Page() {
  await requireRole("CHIEF_MRP");
  return (
    <div>
      <PageHeader title="Vendor Update Status" subtitle="Every vendor with today's update status for each module." />
      <VendorStatusTable vendorIds={null} linkBase="/chief/vendor-status" />
    </div>
  );
}
