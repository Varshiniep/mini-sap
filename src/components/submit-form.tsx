"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import type { SubmitState } from "@/lib/submissions";

type Action = (prev: SubmitState, fd: FormData) => Promise<SubmitState>;

/**
 * Wraps a vendor data-entry form: confirmation before submit, an idempotency
 * key against double clicks, the delay-reason box when the update is late,
 * and the result message.
 */
export function SubmitForm({ action, children, late, dueLabel, submitLabel = "Submit", reasonLabel }: {
  action: Action; children: ReactNode; late: boolean; dueLabel?: string; submitLabel?: string; reasonLabel?: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const showReason = late || (state && !state.ok && state.needsDelayReason);

  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        // Submit manually so a refused submission keeps what the vendor typed
        // (React would otherwise reset the form after every action).
        e.preventDefault();
        if (pending || !window.confirm("Submit this update? It will be saved as a new version and cannot be edited.")) return;
        const form = e.currentTarget;
        // A fresh key per submit: the database rejects a replay of the same key.
        (form.elements.namedItem("idempotencyKey") as HTMLInputElement).value = crypto.randomUUID();
        const fd = new FormData(form);
        startTransition(() => formAction(fd));
      }}
      className="space-y-4"
    >
      <input type="hidden" name="idempotencyKey" defaultValue="" />
      {children}
      {showReason && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3">
          <label htmlFor="delayReason" className="block text-sm font-medium text-amber-900">
            {reasonLabel ?? <>Delay reason (required: this is the first update after the {dueLabel ?? "due time"})</>}
          </label>
          <textarea id="delayReason" name="delayReason" rows={2} maxLength={500} className="mt-1 w-full rounded-md border border-amber-300 px-2 py-1 text-sm" />
        </div>
      )}
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">
          {pending ? "Submitting…" : submitLabel}
        </button>
        {state?.ok && <span role="status" data-at={state.at} className="rounded-md bg-emerald-50 px-3 py-1.5 text-sm text-emerald-800">{state.message}</span>}
        {state && !state.ok && <span role="alert" data-at={state.at} className="rounded-md bg-red-50 px-3 py-1.5 text-sm text-red-700">{state.error}</span>}
      </div>
    </form>
  );
}

export function NumInput({ name, defaultValue, placeholder }: { name: string; defaultValue?: string; placeholder?: string }) {
  return (
    <input name={name} inputMode="decimal" defaultValue={defaultValue} placeholder={placeholder}
      className="w-24 rounded border border-slate-300 px-2 py-1 text-right text-sm tabular-nums focus:border-brand-600 focus:outline-none" />
  );
}
