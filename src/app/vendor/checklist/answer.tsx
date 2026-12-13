"use client";

import { useState } from "react";
import { checklistIndicator, INDICATOR_DOT, type NormRule } from "@/lib/checklist";

const cls = "rounded border border-slate-300 px-2 py-1 text-sm";

/** One checklist answer with a live red / yellow / green indicator against its norm. */
export function ChecklistAnswer({ id, type, options, norm }: { id: string; type: string; options: string[] | null; norm: NormRule }) {
  const [bool, setBool] = useState<boolean | null>(null);
  const [num, setNum] = useState<string>("");
  const [plan, setPlan] = useState<string>("");
  const n = num.trim() === "" ? null : Number(num);
  const pl = plan.trim() === "" ? null : Number(plan);
  const ind = checklistIndicator(norm, { bool, number: Number.isFinite(n) ? n : null, plan: Number.isFinite(pl) ? pl : null });
  const name = `p.${id}`;

  let input;
  if (type === "YES_NO" || type === "CHECKBOX_ISSUE") {
    const [t, f] = type === "YES_NO" ? ["Yes", "No"] : ["Issue", "No issue"];
    input = (
      <div className="flex gap-4 text-sm">
        <label className="flex items-center gap-1"><input type="radio" name={name} value="true" required onChange={() => setBool(true)} /> {t}</label>
        <label className="flex items-center gap-1"><input type="radio" name={name} value="false" required onChange={() => setBool(false)} /> {f}</label>
      </div>
    );
  } else if (type === "PLAN_ACTUAL") {
    input = (
      <div className="flex items-center gap-2 text-sm">
        <label className="flex items-center gap-1 text-xs text-slate-500">Plan
          <input name={`plan.${id}`} inputMode="numeric" required value={plan} onChange={(e) => setPlan(e.target.value)} className={`${cls} w-16 text-right`} />
        </label>
        <label className="flex items-center gap-1 text-xs text-slate-500">Actual
          <input name={name} inputMode="numeric" required value={num} onChange={(e) => setNum(e.target.value)} className={`${cls} w-16 text-right`} />
        </label>
      </div>
    );
  } else if (type === "NUMBER" || type === "PERCENTAGE") {
    input = <input name={name} inputMode="decimal" required value={num} onChange={(e) => setNum(e.target.value)} className={`${cls} w-24 text-right`} />;
  } else if (type === "DATE") {
    input = <input type="date" name={name} required className={cls} />;
  } else if (type === "SELECT") {
    input = <select name={name} defaultValue="" required className={cls}><option value="">-</option>{(options ?? []).map((o) => <option key={o}>{o}</option>)}</select>;
  } else {
    input = <input name={name} maxLength={1000} required className={`${cls} w-64`} />;
  }

  return (
    <div className="flex items-center gap-3">
      {input}
      {norm && (
        <span className="flex items-center gap-1 text-xs" aria-live="polite">
          <span className={`inline-block h-3 w-3 rounded-full ${ind ? INDICATOR_DOT[ind] : "bg-slate-200"}`} />
          {ind === "RED" ? <span className="font-medium text-red-700">below norm</span> : ind === "YELLOW" ? <span className="text-amber-700">watch</span> : ind === "GREEN" ? <span className="text-emerald-700">ok</span> : null}
        </span>
      )}
    </div>
  );
}
