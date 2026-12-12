"use client";

import { useActionState, useEffect, useRef } from "react";
import type { SubmitState } from "@/lib/submissions";

type Action = (prev: SubmitState, fd: FormData) => Promise<SubmitState>;
const inp = "w-full rounded border border-slate-300 px-2 py-1 text-sm focus:border-brand-600 focus:outline-none";
const lbl = "block text-xs font-medium text-slate-600";

/** Lets the vendor type a new sub-part source line (no upload needed). */
export function AddSubpart({ action, endItems }: { action: Action; endItems: { id: string; label: string }[] }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok) ref.current?.reset(); }, [state]);
  return (
    <form ref={ref} action={formAction} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="text-sm font-semibold text-slate-700">Add a sub-part</div>
      <p className="text-xs text-slate-500">Type a sub-part used in one of your KD parts. It appears in the table above straight away.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <label className="col-span-2"><span className={lbl}>KD part (HMI end item)</span>
          <select name="end" required className={inp} defaultValue="">
            <option value="" disabled>Select KD part</option>
            {endItems.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        <label><span className={lbl}>Model code</span><input name="model" maxLength={60} defaultValue="Common" className={inp} /></label>
        <label><span className={lbl}>Sub-part number (optional)</span><input name="subno" maxLength={60} className={inp} /></label>
        <label className="col-span-2"><span className={lbl}>Sub-part name</span><input name="subname" required maxLength={200} className={inp} placeholder="e.g. Spring - Bulb H7" /></label>
        <label><span className={lbl}>Sub-part source</span>
          <select name="source" className={inp} defaultValue="KD"><option value="KD">KD</option><option value="LP">LP</option></select>
        </label>
        <label><span className={lbl}>Origin country</span><input name="origin" required maxLength={60} className={inp} placeholder="e.g. Korea" /></label>
        <label><span className={lbl}>Transit time (days)</span><input name="transitdays" required inputMode="numeric" className={inp} placeholder="e.g. 24" /></label>
        <label className="col-span-3"><span className={lbl}>Route from import country to Chennai</span><input name="route" maxLength={200} className={inp} placeholder="e.g. Korea → Incheon → Chennai" /></label>
      </div>
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900 disabled:opacity-60">
          {pending ? "Adding…" : "Add sub-part"}
        </button>
        {state?.ok && <span role="status" data-at={state.at} className="rounded-md bg-emerald-50 px-3 py-1.5 text-sm text-emerald-800">{state.message}</span>}
        {state && !state.ok && <span role="alert" data-at={state.at} className="rounded-md bg-red-50 px-3 py-1.5 text-sm text-red-700">{state.error}</span>}
      </div>
    </form>
  );
}
