"use client";

import { useActionState, useState } from "react";
import { login } from "@/lib/auth-actions";

const box = "flex items-center gap-3 rounded-lg border border-slate-300 bg-white/90 px-3 focus-within:border-brand-600 focus-within:ring-1 focus-within:ring-brand-600";

function UserIcon() {
  return <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-slate-600" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" strokeLinecap="round" /></svg>;
}
function LockIcon() {
  return <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-slate-600" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /><circle cx="12" cy="15.5" r="1.2" fill="currentColor" /></svg>;
}
function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
      {off && <path d="M4 4l16 16" strokeLinecap="round" />}
    </svg>
  );
}

export function LoginForm() {
  const [state, action, pending] = useActionState(login, undefined);
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="space-y-5">
      <div>
        <div className={`${box} py-1.5`}>
          <UserIcon />
          <div className="min-w-0 flex-1">
            <label htmlFor="loginId" className="block border-b border-slate-200 pb-0.5 text-sm text-slate-600">User ID</label>
            <input id="loginId" name="loginId" autoComplete="username" placeholder="e.g. V001, MRP001"
              className="w-full bg-transparent py-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none" />
          </div>
        </div>
        {state?.fieldErrors?.loginId && <p className="mt-1 text-xs text-red-600">{state.fieldErrors.loginId[0]}</p>}
      </div>
      <div>
        <div className={`${box} py-3.5`}>
          <LockIcon />
          <input id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" placeholder="Password" aria-label="Password"
            className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none" />
          {/* A span, not a button, so the Sign In button stays the form's button. */}
          <span role="button" tabIndex={0} aria-label={show ? "Hide password" : "Show password"} title={show ? "Hide password" : "Show password"}
            onClick={() => setShow((v) => !v)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShow((v) => !v); } }}
            className="cursor-pointer rounded p-0.5 text-slate-500 hover:text-slate-800 focus:outline-none focus:ring-1 focus:ring-brand-600">
            <EyeIcon off={!show} />
          </span>
        </div>
        {state?.fieldErrors?.password && <p className="mt-1 text-xs text-red-600">{state.fieldErrors.password[0]}</p>}
      </div>
      {state?.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <button disabled={pending} className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-900 px-3 py-3.5 text-base font-semibold text-white shadow hover:bg-brand-800 disabled:opacity-60">
        {pending ? "Signing in…" : <>Sign In <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg></>}
      </button>
      <div className="flex items-center gap-3 text-xs text-slate-500"><span className="h-px flex-1 bg-slate-300" />or<span className="h-px flex-1 bg-slate-300" /></div>
      <p className="text-center text-xs text-slate-600">Forgot password? Ask the administrator to reset it.</p>
    </form>
  );
}
