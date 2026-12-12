"use client";

import { useActionState, useEffect, useRef } from "react";
import type { SubmitState } from "@/lib/submissions";

type Action = (prev: SubmitState, fd: FormData) => Promise<SubmitState>;
const inp = "w-full rounded border border-slate-300 px-2 py-1 text-sm focus:border-brand-600 focus:outline-none";
const lbl = "block text-xs font-medium text-slate-600";

/** Lets the vendor type a new FG-to-L2 sub-part line (no upload needed). */
export function AddMapping({ action, fgOptions }: { action: Action; fgOptions: { id: string; label: string }[] }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok) ref.current?.reset(); }, [state]);
  return (
    <form ref={ref} action={formAction} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="text-sm font-semibold text-slate-700">Add an L2 sub-part</div>
      <p className="text-xs text-slate-500">Type the sub-part used in one of your finished goods. It appears in the table above straight away, ready for today&apos;s figures.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <label className="col-span-2"><span className={lbl}>FG material</span>
          <select name="fg" required className={inp} defaultValue="">
            <option value="" disabled>Select FG material</option>
            {fgOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        <label><span className={lbl}>Vendor FG part no (optional)</span><input name="vfg" maxLength={60} className={inp} /></label>
        <label><span className={lbl}>Usage per FG</span><input name="usage" required inputMode="decimal" defaultValue="1" className={inp} /></label>
        <label><span className={lbl}>L2 part no</span><input name="l2no" required maxLength={40} className={inp} placeholder="e.g. 200045" /></label>
        <label className="col-span-2"><span className={lbl}>L2 description</span><input name="l2name" required maxLength={200} className={inp} placeholder="e.g. Hex Flange Bolt M8x20" /></label>
        <label><span className={lbl}>Source</span>
          <select name="source" className={inp} defaultValue="LP"><option value="LP">LP (local)</option><option value="KD">KD (import)</option></select>
        </label>
        <label className="col-span-2"><span className={lbl}>Sub-vendor name</span><input name="svname" required maxLength={200} className={inp} /></label>
        <label className="col-span-2"><span className={lbl}>Sub-vendor location</span><input name="svloc" maxLength={200} className={inp} placeholder="e.g. Ambattur, Chennai" /></label>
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
