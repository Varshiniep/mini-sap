"use client";

import { useActionState } from "react";
import { checkPlanFile, type CheckState } from "./actions";

const cls = "rounded border border-slate-300 px-2 py-1 text-sm";

/** Upload a plan change file (only the changed days) and check its feasibility without publishing it. */
export function CheckPlanForm() {
  const [state, action, pending] = useActionState<CheckState, FormData>(checkPlanFile, undefined);
  return (
    <div className="space-y-3" data-export>
      <form action={action} className="grid gap-3 text-sm md:grid-cols-[1fr_1fr_auto] md:items-end" data-check-upload>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Plan change file (.xlsx, only the changed days)
          <input type="file" name="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className={cls} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Reason or note (optional)
          <input name="reason" maxLength={500} placeholder="e.g. Customer asked for +20 % on 16-17 Dec" className={cls} />
        </label>
        <button disabled={pending} className="rounded-md bg-brand-600 px-4 py-1.5 text-white hover:bg-brand-700 disabled:opacity-60">
          {pending ? "Checking…" : "Upload and check feasibility"}
        </button>
      </form>
      {state && !state.ok && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-medium">{state.message}</p>
          {state.total > 0 && <p className="mt-1">{state.fileName}: {state.total} rows · {state.valid} valid · {state.rejected} rejected · {state.duplicate} duplicate</p>}
          {state.errors.length > 0 && (
            <div className="mt-2 max-h-60 overflow-auto rounded border border-red-200 bg-white">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="sticky top-0 bg-slate-50"><tr><th className="px-2 py-1">Excel row</th><th className="px-2 py-1">Problem</th></tr></thead>
                <tbody>{state.errors.map((e) => <tr key={e.row} className="border-t border-slate-100"><td className="px-2 py-1 font-mono">{e.row}</td><td className="px-2 py-1">{e.message}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
