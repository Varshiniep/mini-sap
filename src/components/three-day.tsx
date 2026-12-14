/** The 3-day plan with its parts underneath, so it can be checked: closing stock + WIP + D + D+1 + D+2. */
export type ThreeDayParts = [number | null, number | null, number | null, number | null, number | null];

const f = (v: number | null) => (v === null ? "0" : v.toLocaleString("en-IN"));

export function ThreeDayValue({ total, parts }: { total: number; parts: ThreeDayParts }) {
  const [c, w, d0, d1, d2] = parts;
  const saved = c !== null || w !== null;
  const title = saved
    ? `Closing stock ${f(c)} + WIP ${f(w)} + D ${f(d0)} + D+1 ${f(d1)} + D+2 ${f(d2)} = ${f(total)}`
    : `Daily Material Requirement Plan not saved yet: D ${f(d0)} + D+1 ${f(d1)} + D+2 ${f(d2)} = ${f(total)}`;
  return (
    <span title={title} data-three-parts={parts.map((v) => v ?? 0).join("+")}>
      <span data-three>{total.toLocaleString("en-IN")}</span>
      <span className="block text-[10px] font-normal leading-tight text-slate-500">
        {saved ? <>CS {f(c)} + WIP {f(w)}<br />+ D {f(d0)} + {f(d1)} + {f(d2)}</> : <>D {f(d0)} + {f(d1)} + {f(d2)}</>}
      </span>
    </span>
  );
}
