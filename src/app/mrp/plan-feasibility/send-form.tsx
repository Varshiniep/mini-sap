"use client";

import { useActionState } from "react";
import { sendFeasibility, type SendState } from "./actions";

/** Sends the plan change's feasibility results to the Chief MRP, with the MRP's remarks. */
export function SendFeasibilityForm({ change, parts }: { change: string; parts: number }) {
  const [state, action, pending] = useActionState<SendState, FormData>(sendFeasibility, undefined);
  return (
    <form action={action} className="space-y-2" data-export>
      <input type="hidden" name="change" value={change} />
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Your remarks for the Chief MRP (optional, added to every part)
        <textarea name="remarks" maxLength={1000} rows={2} className="w-full max-w-2xl rounded border border-slate-300 px-2 py-1 text-sm" placeholder="e.g. V004 confirmed an extra shift from 15 Dec" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending || parts === 0} className="rounded-md bg-brand-600 px-4 py-1.5 text-sm text-white hover:bg-brand-700 disabled:opacity-60">
          {pending ? "Sending…" : `Send feasibility of ${parts} changed parts to the Chief MRP`}
        </button>
        {state && <span role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-emerald-700" : "text-red-700"}`}>{state.message}</span>}
      </div>
    </form>
  );
}
