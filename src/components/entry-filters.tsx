import type { ReactNode } from "react";
import { FilterBar, FilterField, inputCls } from "@/components/ui";

/** Date (and plant) drop-downs on the vendor entry sheets; submits as ?date=&plant=. */
export function EntryFilters({ date, today, plants, plant }: { date: string; today: string; plants?: string[]; plant?: string }) {
  return (
    <FilterBar>
      <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} data-entry-date /></FilterField>
      {plants && (
        <FilterField label="Plant">
          <select name="plant" defaultValue={plant ?? ""} className={inputCls} data-entry-plant>
            <option value="">All plants</option>
            {plants.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </FilterField>
      )}
    </FilterBar>
  );
}

/** A past day is shown read-only; only today can be entered. */
export function PastDay({ children }: { children: ReactNode }) {
  return (
    <fieldset disabled className="space-y-2" data-past-day>
      <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">Past day · view only</div>
      {children}
    </fieldset>
  );
}

export const plantOf = (sp: Record<string, string | string[] | undefined>) => {
  const p = Array.isArray(sp.plant) ? sp.plant[0] : sp.plant;
  return p && /^[A-Za-z0-9_-]{1,20}$/.test(p) ? p : undefined;
};
