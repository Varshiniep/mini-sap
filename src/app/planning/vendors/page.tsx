import { requireRole } from "@/lib/dal";
import { PageHeader } from "@/components/ui";
import { VendorStatusTable } from "@/components/screens/vendor-list";

export default async function Page() {
  await requireRole("PLANNING");
  return (
    <div>
      <PageHeader title="Vendors" subtitle="Vendor master with today's update status." />
      <VendorStatusTable vendorIds={null} linkBase="/planning/vendors" />
    </div>
  );
}
