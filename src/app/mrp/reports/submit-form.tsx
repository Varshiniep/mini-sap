"use client";

import { useActionState } from "react";
import { submitDailyReport, type RepState } from "./actions";

export function SubmitReportForm({ existing }: { existing: number }) {
  const [state, action, pending] = useActionState<RepState, FormData>(submitDailyReport, undefined);
  return (
    <form action={action} onSubmit={(e) => { if (!window.confirm(existing ? "Submit a corrected version of today's report?" : "Submit today's report to the Chief MRP?")) e.preventDefault(); }} className="flex flex-wrap items-end gap-3 text-sm">
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">SDH review details (optional)
        <input name="sdh" maxLength={500} placeholder="e.g. SDH review 12:00" className="w-72 rounded border border-slate-300 px-2 py-1 text-sm" />
      </label>
      <button disabled={pending} className="rounded-md bg-brand-600 px-4 py-1.5 text-white hover:bg-brand-700 disabled:opacity-60">{pending ? "Submitting…" : existing ? "Submit corrected version" : "Submit today's report"}</button>
      {state && <span role={state.ok ? "status" : "alert"} className={state.ok ? "text-emerald-700" : "text-red-700"}>{state.message}</span>}
    </form>
  );
}
