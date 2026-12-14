"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const two = (n: number) => String(n).padStart(2, "0");
const span = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
};
const istClock = (t: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(t);

/**
 * Live checklist timer for the MRP: counts down to the 10:00 due time, then to the
 * 10:01 alert (vendor e-mail + MRP portal alert) and the 10:31 escalation. The page
 * refreshes shortly after each step so the new alerts and statuses show by themselves.
 */
export function ChecklistTimer({ dueAt, stage1At, stage2At, pending, offsetMs = 0 }: { dueAt: string; stage1At: string; stage2At: string; pending: number; offsetMs?: number }) {
  const router = useRouter();
  const due = new Date(dueAt).getTime(), s1 = new Date(stage1At).getTime(), s2 = new Date(stage2At).getTime();
  const [now, setNow] = useState<number | null>(null);
  const refreshed = useRef(new Set<number>());
  useEffect(() => {
    const tick = () => {
      const t = Date.now() + offsetMs;   // offsetMs: demo clock shift (0 normally)
      setNow(t);
      // The server timer runs within ~20 s of the minute; refresh 45 s after each step.
      for (const at of [due, s1, s2]) {
        if (t >= at + 45_000 && t < at + 120_000 && !refreshed.current.has(at)) { refreshed.current.add(at); router.refresh(); }
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [due, s1, s2, router, offsetMs]);
  if (now === null) return null;

  const step =
    now < due ? { label: "Checklist due at 10:00 IST", left: due - now, tone: "border-slate-200 bg-white" }
    : now < s1 ? { label: "10:01 alert e-mail to vendors not submitted", left: s1 - now, tone: "border-amber-300 bg-amber-50" }
    : now < s2 ? { label: "Grace period ends · 10:31 escalation to Chief MRP", left: s2 - now, tone: "border-orange-300 bg-orange-50" }
    : null;
  return (
    <div data-checklist-timer className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 ${step?.tone ?? "border-red-200 bg-red-50"}`}>
      <div>
        <div className="text-sm font-medium text-slate-700">{step ? step.label : "10:01 alerts and 10:31 escalation have run for today"}</div>
        <div className="text-xs text-slate-500">Now {istClock(now)} IST · {pending} of your vendors not submitted yet</div>
      </div>
      {step && <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900">{span(step.left)}</span>}
    </div>
  );
}
