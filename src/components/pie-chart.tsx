/** A small donut chart (server-rendered SVG) with a legend of counts and percentages. */
export type PieSlice = { label: string; value: number; color: string };

export function PieChart({ slices, title, unit = "vendors" }: { slices: PieSlice[]; title: string; unit?: string }) {
  const total = slices.reduce((a, s) => a + s.value, 0);
  const r = 15.9155; // circumference 100, so dash lengths are percentages
  let offset = 25;   // start at 12 o'clock
  return (
    <figure className="flex items-center gap-5" aria-label={title} data-pie={title}>
      <svg viewBox="0 0 42 42" className="h-32 w-32 shrink-0" role="img">
        <title>{`${title}: ${slices.map((s) => `${s.label} ${s.value}`).join(", ")}`}</title>
        <circle cx="21" cy="21" r={r} fill="none" stroke="#e2e8f0" strokeWidth="7" />
        {total > 0 && slices.filter((s) => s.value > 0).map((s) => {
          const pct = (s.value / total) * 100;
          const el = (
            <circle key={s.label} cx="21" cy="21" r={r} fill="none" stroke={s.color} strokeWidth="7"
              strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={offset} />
          );
          offset -= pct;
          return el;
        })}
        <text x="21" y="20" textAnchor="middle" className="fill-slate-900" style={{ fontSize: 8, fontWeight: 600 }}>{total}</text>
        <text x="21" y="26.5" textAnchor="middle" className="fill-slate-500" style={{ fontSize: 3.6 }}>{unit}</text>
      </svg>
      <figcaption className="space-y-1.5 text-sm">
        {slices.map((s) => (
          <div key={s.label} className="flex items-center gap-2" data-slice={s.label}>
            <span className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: s.color }} />
            <span className="text-slate-700">{s.label}</span>
            <span className="font-semibold tabular-nums text-slate-900">{s.value}</span>
            <span className="text-xs text-slate-400">{total ? `${Math.round((s.value / total) * 100)}%` : ""}</span>
          </div>
        ))}
      </figcaption>
    </figure>
  );
}
