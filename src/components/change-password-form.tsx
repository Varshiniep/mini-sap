"use client";

import { useActionState } from "react";
import { changeOwnPassword, type PasswordState } from "@/lib/password-actions";

const cls = "w-full rounded border border-slate-300 px-2 py-1.5 text-sm text-slate-800";

export function ChangePasswordForm({ required }: { required: boolean }) {
  const [state, action, pending] = useActionState<PasswordState, FormData>(changeOwnPassword, undefined);
  return (
    <form action={action} className="space-y-3" data-change-password>
      {required && !state?.ok && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Your administrator set a temporary password. Please choose your own password now.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">Current password<input name="current" type="password" required autoComplete="current-password" className={cls} /></label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">New password<input name="next" type="password" required autoComplete="new-password" className={cls} /></label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">Repeat new password<input name="confirm" type="password" required autoComplete="new-password" className={cls} /></label>
      </div>
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">{pending ? "Saving…" : "Change password"}</button>
        {state?.error && <span role="alert" className="text-sm text-red-700">{state.error}</span>}
        {state?.ok && <span role="status" className="text-sm text-emerald-700">{state.ok}</span>}
      </div>
    </form>
  );
}
