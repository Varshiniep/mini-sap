import { requireRole } from "@/lib/dal";
import { PageHeader } from "@/components/ui";
import { businessToday } from "@/lib/scope";
import { vendorReliability } from "@/lib/vendor-reliability";
import { ReliabilityView } from "@/components/screens/reliability";

/** Vendor Reliability Score for all vendors, with each vendor's MRP: Chief MRP. */
export default async function Page() {
  await requireRole("CHIEF_MRP");
  const date = businessToday();
  const rows = await vendorReliability(null, date);
  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Reliability Score" subtitle="All vendors ranked out of 100 on 9 criteria: checklist on time, stock accuracy, shortage risk, daily updates complete, supply fulfilment, quality (rejection rate), response to the 10:01 alert, remark completeness and on-time streak." />
      <ReliabilityView rows={rows} date={date} showMrp linkBase="/chief/vendor-status" />
    </div>
  );
}
