import Link from "next/link";
import { Card, Kpi, Badge } from "@/components/ui";
import { PieChart } from "@/components/pie-chart";
import { CRITERIA, GRADE_TONE, WINDOW_DAYS, type Reliability, type Grade } from "@/lib/vendor-reliability";
import { fmtDate } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 align-top";
const GRADE_COLOR: Record<Grade, string> = { A: "#059669", B: "#f59e0b", C: "#dc2626" };
const GRADE_TEXT: Record<Grade, string> = { A: "A · reliable (85+)", B: "B · watch (70-84)", C: "C · at risk (below 70)" };

/** Points bar for one criterion: green when at least 85 % of the points, amber from 70 %, else red. */
function Bar({ value, max }: { value: number; max: number }) {
  const share = max ? value / max : 0;
  const color = share >= 0.85 ? "bg-emerald-500" : share >= 0.7 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="min-w-20">
      <div className="flex justify-between text-xs tabular-nums"><span className="font-semibold">{value.toFixed(1)}</span><span className="text-slate-400">/{max}</span></div>
      <div className="mt-0.5 h-1.5 rounded bg-slate-200"><div className={`h-1.5 rounded ${color}`} style={{ width: `${Math.round(share * 100)}%` }} /></div>
    </div>
  );
}

/**
 * Vendor Reliability Score: ranked vendors with the 7 criteria, grade pie, and a red flag for grade C vendors.
 * Used by the MRP (own vendors) and the Chief MRP (all vendors, with the MRP column).
 */
export function ReliabilityView({ rows, date, showMrp, linkBase }: { rows: Reliability[]; date: string; showMrp: boolean; linkBase?: string }) {
  const count = (g: Grade) => rows.filter((r) => r.grade === g).length;
  const avg = rows.length ? Math.round(rows.reduce((a, r) => a + r.score, 0) / rows.length) : 0;
  const flagged = rows.filter((r) => r.grade === "C");
  const label = (k: string) => CRITERIA.find((c) => c.key === k)!.label;
  const crit = CRITERIA.map((c) => ({ ...c, avg: rows.length ? rows.reduce((a, r) => a + r.points[c.key], 0) / rows.length : 0 }));
  const byMrp = showMrp
    ? [...new Set(rows.map((r) => r.mrpCode ?? "-"))].sort().map((m) => {
        const rs = rows.filter((r) => (r.mrpCode ?? "-") === m);
        return { m, n: rs.length, avg: Math.round(rs.reduce((a, r) => a + r.score, 0) / rs.length), c: rs.filter((r) => r.grade === "C").length };
      })
    : [];
  return (
    <div className="space-y-4" data-reliability>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Kpi label="Vendors scored" value={rows.length} hint={`${WINDOW_DAYS} days to ${fmtDate(date)}`} />
        <Kpi label="Average score" value={`${avg} / 100`} />
        <Kpi label="Grade A" value={count("A")} hint="85 and above" />
        <Kpi label="Grade B" value={count("B")} hint="70 to 84" />
        <Kpi label="Grade C (red flag)" value={count("C")} hint="below 70" />
      </div>

      {flagged.length > 0 && (
        <section data-reliability-flags className="rounded-lg border border-red-300 bg-red-50 px-4 py-3">
          <h2 className="text-sm font-semibold text-red-800">Red flag: {flagged.length} vendor{flagged.length === 1 ? "" : "s"} below 70</h2>
          <ul className="mt-1 space-y-0.5 text-sm text-red-900">
            {flagged.slice(0, 12).map((r) => (
              <li key={r.vendorId}>
                <span className="font-semibold">{r.vendorCode}</span> {r.vendorName}{showMrp && r.mrpCode ? ` (${r.mrpCode})` : ""}: score {r.score}. Weakest: {label(r.weakest)} ({r.detail[r.weakest]}).
              </li>
            ))}
            {flagged.length > 12 && <li>and {flagged.length - 12} more in the table below.</li>}
          </ul>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Vendors by grade">
          <PieChart title="Vendors by grade" slices={(["A", "B", "C"] as Grade[]).map((g) => ({ label: GRADE_TEXT[g], value: count(g), color: GRADE_COLOR[g] }))} />
        </Card>
        <Card title="Average points per criterion" className="lg:col-span-2">
          <div className="space-y-2">
            {crit.map((c) => (
              <div key={c.key} className="grid grid-cols-[12rem_1fr] items-center gap-3 text-sm">
                <span className="text-slate-700">{c.label} <span className="text-xs text-slate-400">({c.max})</span></span>
                <Bar value={c.avg} max={c.max} />
              </div>
            ))}
          </div>
        </Card>
      </div>

      {showMrp && byMrp.length > 1 && (
        <Card title="By MRP">
          <table className="w-full border-collapse" data-reliability-mrp>
            <thead><tr>{["MRP", "Vendors", "Average score", "Grade C vendors"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{byMrp.map((x) => (
              <tr key={x.m}><td className={td}>{x.m}</td><td className={`${td} text-right`}>{x.n}</td><td className={`${td} text-right font-semibold`}>{x.avg}</td>
                <td className={`${td} text-right ${x.c ? "font-semibold text-red-700" : ""}`}>{x.c}</td></tr>
            ))}</tbody>
          </table>
        </Card>
      )}

      <Card title={`Ranking (${rows.length} vendors)`}>
        <div className="max-h-[75vh] overflow-auto">
          <table className="w-full border-collapse" data-reliability-table>
            <thead className="sticky top-0 z-10">
              <tr>
                {["Rank", "Vendor", ...(showMrp ? ["MRP"] : []), "Score", "Grade", ...CRITERIA.map((c) => `${c.label} (${c.max})`), "Needs work"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={8 + (showMrp ? 1 : 0) + CRITERIA.length} className={td}>No vendors.</td></tr>}
              {rows.map((r, i) => (
                <tr key={r.vendorId} data-grade={r.grade} className={r.grade === "C" ? "bg-red-50" : undefined}>
                  <td className={`${td} text-right tabular-nums`}>{i + 1}</td>
                  <td className={td}>
                    {linkBase ? <Link href={`${linkBase}/${r.vendorCode}`} className="font-medium text-brand-600 hover:underline">{r.vendorCode}</Link> : <span className="font-medium">{r.vendorCode}</span>}
                    <div className="text-[11px] text-slate-500">{r.vendorName}</div>
                  </td>
                  {showMrp && <td className={td}>{r.mrpCode ?? "-"}</td>}
                  <td className={`${td} text-right text-base font-semibold tabular-nums`}>{r.score}</td>
                  <td className={td}><Badge tone={GRADE_TONE[r.grade]}>{r.grade === "C" ? "C · red flag" : r.grade}</Badge></td>
                  {CRITERIA.map((c) => (
                    <td key={c.key} className={td} title={r.detail[c.key]}>
                      <Bar value={r.points[c.key]} max={c.max} />
                      <div className="mt-0.5 text-[11px] leading-tight text-slate-500">{r.detail[c.key]}</div>
                    </td>
                  ))}
                  <td className={`${td} text-xs`}>{r.grade === "A" ? "-" : label(r.weakest)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="How the score is worked out">
        <ul className="space-y-1 text-sm text-slate-700">
          {CRITERIA.map((c) => <li key={c.key}><span className="font-semibold">{c.label} ({c.max} points):</span> {c.how}</li>)}
          <li><span className="font-semibold">Grade:</span> A = 85 and above (reliable), B = 70 to 84 (watch), C = below 70 (red flag, follow up with the vendor). Recalculated every time the page opens, from the last {WINDOW_DAYS} days.</li>
        </ul>
      </Card>
    </div>
  );
}
