/**
 * Coverage (D+N) worked out from the production plan. Shared by the vendor entry
 * sheets (live, as the vendor types) and the server actions (saved value).
 */

/** Days covered when the vendor gives the quantity it can supply for each plan day (D+0 onward). */
export function coverageDays(plan: (number | null)[], cover: (number | null)[]): number | null {
  if (cover.every((c) => c === null)) return null;
  let days = 0;
  for (let k = 0; k < plan.length; k++) {
    const req = plan[k], q = cover[k];
    if (req === null || req === 0) { days += 1; continue; } // no production that day
    if (q === null) break;
    if (q >= req) { days += 1; continue; }
    days += q / req;
    break;
  }
  return Math.round(days * 100) / 100;
}

/** Days a stock quantity lasts against the plan requirement, D+0 onward (the stock is used up day by day). */
export function stockCoverageDays(stock: number | null, plan: (number | null)[]): number | null {
  if (stock === null || Number.isNaN(stock)) return null;
  let left = stock, days = 0;
  for (const req of plan) {
    if (req === null || req === 0) { days += 1; continue; }
    if (left >= req) { left -= req; days += 1; continue; }
    days += left / req;
    break;
  }
  return Math.round(days * 100) / 100;
}

/** Whole days, as shown in the reports (D+N). */
export const wholeDays = (d: number | null) => (d === null ? null : Math.floor(d));
