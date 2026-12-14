import Link from "next/link";
/** Server-rendered SVG bar charts (no client JavaScript). */
export type BarSeries = { label: string; color: string; values: number[] };

/** A round axis maximum that splits into 4 whole-number steps. */
function niceMax(v: number) {
  if (v <= 4) return 4;
  const raw = v / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((x) => x >= raw) ?? 10 * p;
  return Math.ceil(step) * 4;
}

function Legend({ series }: { series: { label: string; color: string }[] }) {
  return (
    <div className="mb-2 flex flex-wrap gap-4 text-xs text-slate-600">
      {series.map((s) => (
        <span key={s.label} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} />{s.label}</span>
      ))}
    </div>
  );
}

/** Vertical stacked bars, one bar per category (e.g. per day). */
export function StackedBarChart({ title, categories, series, height = 220 }: { title: string; categories: string[]; series: BarSeries[]; height?: number }) {
  const totals = categories.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const max = niceMax(Math.max(0, ...totals));
  const W = Math.max(960, categories.length * 44), H = height, padL = 34, padB = 34, padT = 8;
  const plotH = H - padB - padT, step = (W - padL) / Math.max(1, categories.length), bw = Math.min(30, step * 0.65);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(max * t));
  return (
    <figure data-bar-chart={title} aria-label={title}>
      <Legend series={series} />
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full min-w-[640px]" role="img">
          <title>{title}</title>
          {ticks.map((t) => {
            const y = padT + plotH - (t / max) * plotH;
            return (
              <g key={t}>
                <line x1={padL} x2={W} y1={y} y2={y} stroke="#e2e8f0" strokeWidth={1} />
                <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={10} fill="#64748b">{t}</text>
              </g>
            );
          })}
          {categories.map((c, i) => {
            const x = padL + i * step + (step - bw) / 2;
            let y = padT + plotH;
            return (
              <g key={c}>
                {series.map((s) => {
                  const v = s.values[i] ?? 0;
                  if (!v) return null;
                  const h = (v / max) * plotH;
                  y -= h;
                  return <rect key={s.label} x={x} y={y} width={bw} height={h} fill={s.color}><title>{`${c} · ${s.label}: ${v}`}</title></rect>;
                })}
                <text x={x + bw / 2} y={H - padB + 14} textAnchor="middle" fontSize={10} fill="#475569">{c}</text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

/** Horizontal bars, one per item, with the value at the end of the bar. */
export function HBarChart({ title, items, color, max, unit = "" }: { title: string; items: { label: string; value: number; hint?: string; href?: string }[]; color: string; max?: number; unit?: string }) {
  const top = max ?? niceMax(Math.max(0, ...items.map((i) => i.value)));
  return (
    <figure data-hbar-chart={title} aria-label={title} className="space-y-1.5">
      {items.length === 0 && <div className="text-sm text-slate-400">No data.</div>}
      {items.map((it) => (
        <div key={it.label} className="grid grid-cols-[7rem_1fr_3.5rem] items-center gap-2 text-xs" title={it.hint}>
          {it.href ? <Link href={it.href} className="truncate text-brand-600 hover:underline">{it.label}</Link> : <span className="truncate text-slate-700">{it.label}</span>}
          <span className="h-3.5 rounded-sm bg-slate-100">
            <span className="block h-3.5 rounded-sm" style={{ width: `${top ? Math.min(100, (it.value / top) * 100) : 0}%`, backgroundColor: color }} />
          </span>
          <span className="text-right font-semibold tabular-nums text-slate-900">{it.value}{unit}</span>
        </div>
      ))}
    </figure>
  );
}
