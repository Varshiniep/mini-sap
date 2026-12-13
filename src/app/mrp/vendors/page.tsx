import { requireRole } from "@/lib/dal";
import { visibleVendorIds, businessToday } from "@/lib/scope";
import { PageHeader, Note, FilterBar, FilterField, inputCls } from "@/components/ui";
import { VendorStatusTable } from "@/components/screens/vendor-list";
import { fmtDate, pickDate } from "@/lib/format";

export default async function Page({ searchParams }: PageProps<"/mrp/vendors">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const ids = await visibleVendorIds(s);
  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Monitoring" subtitle={`Your assigned vendors (${ids?.length ?? 0}) · reporting date ${fmtDate(date)}`} />
      <FilterBar>
        <FilterField label="Reporting date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
      </FilterBar>
      <Note>Opens on today&apos;s date; pick an earlier date to see that day. A module turns green (Updated) once the vendor has submitted it for the day. KD stock is a weekly (Monday) update.</Note>
      <VendorStatusTable vendorIds={ids} linkBase="/mrp/vendors" date={date} />
    </div>
  );
}
