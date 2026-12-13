import { requireRole } from "@/lib/dal";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, RangeSelect, VendorSelect, Kpi, pickDays } from "@/components/ui";
import { DayWiseTable, dayWise, PerformanceTable, vendorPerformance } from "@/components/screens/analysis";
import { PieChart } from "@/components/pie-chart";
import { StackedBarChart, HBarChart } from "@/components/bar-chart";
import { addDays, fmtDate } from "@/lib/format";

const GREEN = "#16a34a", AMBER = "#f59e0b", ORANGE = "#ea580c", RED = "#dc2626";
const short = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });

export default async function Page({ searchParams }: PageProps<"/mrp/history">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const days = pickDays(sp.days);
  const to = businessToday();
  const from = addDays(to, -(days - 1));
  const { vendors, ids, code } = await scopedVendors(s, sp.vendor);
  const [perf, byDayDesc] = await Promise.all([vendorPerformance(ids, from, to), dayWise(from, to, s.mrpId)]);
  const byDay = [...byDayDesc].reverse();
  const sum = (k: "on_time" | "in_grace" | "after_grace" | "missed") => perf.reduce((a, r) => a + r[k], 0);
  const totalDays = sum("on_time") + sum("in_grace") + sum("after_grace") + sum("missed");
  const onTimePct = (r: (typeof perf)[number]) => {
    const t = r.on_time + r.in_grace + r.after_grace + r.missed;
    return t ? Math.round((r.on_time / t) * 100) : 0;
  };
  const byOnTime = [...perf].sort((a, b) => onTimePct(a) - onTimePct(b)).slice(0, 12);
  const byRed = [...perf].filter((r) => r.red_points > 0).sort((a, b) => b.red_points - a.red_points).slice(0, 12);
  const cats = byDay.map((d) => short(d.reporting_date));

  return (
    <div className="space-y-4">
      <PageHeader title="History & Analytics" subtitle={`${fmtDate(from)} to ${fmtDate(to)} · your assigned vendors`} />
      <FilterBar>
        <FilterField label="Period"><RangeSelect value={days} /></FilterField>
        <FilterField label="Vendor"><VendorSelect vendors={vendors} value={code} /></FilterField>
      </FilterBar>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Vendors" value={perf.length} />
        <Kpi label="Checklist days" value={totalDays} />
        <Kpi label="On-time rate" value={totalDays ? `${Math.round((sum("on_time") / totalDays) * 100)}%` : "—"} />
        <Kpi label="Not submitted" value={sum("missed")} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Daily checklist timing (period)">
          <PieChart title="Checklist timing" unit="days" slices={[
            { label: "On time", value: sum("on_time"), color: GREEN },
            { label: "In grace", value: sum("in_grace"), color: AMBER },
            { label: "After grace time", value: sum("after_grace"), color: ORANGE },
            { label: "Not submitted", value: sum("missed"), color: RED },
          ]} />
        </Card>
        <Card title="Lowest on-time rate by vendor" className="lg:col-span-2">
          <HBarChart title="On-time rate" color={GREEN} max={100} unit="%" items={byOnTime.map((r) => ({ label: r.vendor_code, value: onTimePct(r), hint: r.vendor_name }))} />
        </Card>
      </div>
      <Card title="Daily checklist by day">
        <StackedBarChart title="Checklist by day" categories={cats} series={[
          { label: "On time", color: GREEN, values: byDay.map((d) => d.on_time) },
          { label: "In grace", color: AMBER, values: byDay.map((d) => d.in_grace) },
          { label: "After grace time", color: ORANGE, values: byDay.map((d) => d.after_grace) },
          { label: "Not submitted", color: RED, values: byDay.map((d) => d.missed) },
        ]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Vendors at risk by day (FG / L2 / KD)">
          <StackedBarChart title="Vendors at risk by day" height={200} categories={cats} series={[
            { label: "Red (worst part)", color: RED, values: byDay.map((d) => d.red_vendors) },
            { label: "Potential shortage (worst part)", color: ORANGE, values: byDay.map((d) => d.orange_vendors) },
          ]} />
        </Card>
        <Card title="Checklist red points by vendor">
          <HBarChart title="Red points" color={RED} items={byRed.map((r) => ({ label: r.vendor_code, value: r.red_points, hint: r.vendor_name }))} />
        </Card>
      </div>
      <Card title="Vendor performance (worst first)"><PerformanceTable rows={perf} hrefFor={(r) => `/mrp/checklist?vendor=${r.vendor_code}`} /></Card>
      <Card title="Day by day (all your vendors)"><DayWiseTable rows={byDayDesc} /></Card>
    </div>
  );
}
