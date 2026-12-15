import { requireRole } from "@/lib/dal";
import { PageHeader } from "@/components/ui";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { vendorReliability } from "@/lib/vendor-reliability";
import { ReliabilityView } from "@/components/screens/reliability";

/** Vendor Reliability Score for the MRP's own vendors. */
export default async function Page() {
  const s = await requireRole("MRP");
  const date = businessToday();
  const ids = s.mrpId ? await assignedVendorIds(s.mrpId, date) : [];
  const rows = await vendorReliability(ids, date);
  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Reliability Score" subtitle="Your vendors ranked out of 100 on 5 criteria: checklist on time, stock accuracy, shortage risk, response to the 10:01 alert and remark completeness." />
      <ReliabilityView rows={rows} date={date} showMrp={false} linkBase="/mrp/vendors" />
    </div>
  );
}
