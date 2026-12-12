import { requireRole } from "@/lib/dal";
import { visibleVendorIds, businessToday } from "@/lib/scope";
import { PageHeader, Note } from "@/components/ui";
import { VendorStatusTable } from "@/components/screens/vendor-list";
import { fmtDate } from "@/lib/format";

export default async function Page() {
  const s = await requireRole("MRP");
  const ids = await visibleVendorIds(s);
  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Monitoring" subtitle={`Your assigned vendors · reporting date ${fmtDate(businessToday())}`} />
      <Note>KD stock is a Monday-morning update, so it shows Pending on other days. Module statuses read today&apos;s submissions; risk and coverage columns arrive with the calculation engine (phase 5–6).</Note>
      <VendorStatusTable vendorIds={ids} linkBase="/mrp/vendors" />
    </div>
  );
}
