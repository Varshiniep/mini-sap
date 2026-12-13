"use client";

import Link from "next/link";
import { useActionState } from "react";
import { uploadProductionPlan, type UploadState } from "./actions";

const cls = "rounded border border-slate-300 px-2 py-1 text-sm";

export function UploadForm({ mode = "FULL" }: { mode?: "FULL" | "CHANGE" }) {
  const change = mode === "CHANGE";
  const [state, action, pending] = useActionState<UploadState, FormData>(uploadProductionPlan, undefined);
  return (
    <div className="space-y-4">
      <form action={action} className="grid gap-3 text-sm md:grid-cols-2">
        <input type="hidden" name="mode" value={mode} />
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Excel file (.xlsx)
          <input type="file" name="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className={cls} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">{change ? "Reason for the plan change (required)" : "Revision reason (needed when the month already has a plan)"}
          <input name="reason" maxLength={500} required={change} placeholder="e.g. Customer schedule change from 14 Jan" className={cls} />
        </label>
        <div className="flex items-center gap-3 md:col-span-2">
          <button disabled={pending} className="rounded-md bg-brand-600 px-4 py-1.5 text-white hover:bg-brand-700 disabled:opacity-60">
            {pending ? "Checking and publishing…" : change ? "Upload plan change" : "Upload and publish"}
          </button>
          {pending && <span className="text-slate-500">Large files take a few seconds.</span>}
        </div>
      </form>

      {state && (
        <div role={state.ok ? "status" : "alert"} className={`rounded-lg border p-3 text-sm ${state.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>
          <p className="font-medium">{state.message}</p>
          {state.total > 0 && (
            <p className="mt-1">
              {state.fileName}: {state.total} rows · {state.valid} valid · {state.rejected} rejected · {state.duplicate} duplicate
            </p>
          )}
          {state.ok && state.planCode && (
            <Link className="mt-2 inline-block text-brand-600 underline" href={`/planning/production-plan?month=${state.planCode.replace("PLAN-", "")}`}>
              Open {state.planCode} v{state.versionNo}
            </Link>
          )}
          {state.ok && state.changeCode && <p className="mt-1">Plan change {state.changeCode}: {state.changedLines} changed lines, now with the MRPs for the feasibility check.</p>}
          {state.errors.length > 0 && (
            <div className="mt-3 max-h-80 overflow-auto rounded border border-red-200 bg-white">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="sticky top-0 bg-slate-50"><tr><th className="px-2 py-1">Excel row</th><th className="px-2 py-1">Problem</th></tr></thead>
                <tbody>
                  {state.errors.map((e) => (
                    <tr key={e.row} className="border-t border-slate-100"><td className="px-2 py-1 font-mono">{e.row}</td><td className="px-2 py-1">{e.message}</td></tr>
                  ))}
                </tbody>
              </table>
              {state.rejected + state.duplicate > state.errors.length && (
                <p className="px-2 py-1 text-slate-500">Showing the first {state.errors.length} of {state.rejected + state.duplicate} rows to fix.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
