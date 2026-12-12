"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/** Time left until today's 10:00 IST checklist deadline. Refreshes the page when it runs out, so the remark box appears. */
export function Countdown({ dueAt }: { dueAt: string }) {
  const router = useRouter();
  const due = new Date(dueAt).getTime();
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => {
      const ms = due - Date.now();
      setLeft(ms);
      if (ms <= 0) router.refresh();
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [due, router]);
  if (left === null || left <= 0) return null;
  const s = Math.floor(left / 1000);
  const hh = String(Math.floor(s / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return (
    <div data-countdown className={`flex items-center justify-between rounded-lg border px-4 py-3 ${s < 1800 ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}>
      <span className="text-sm font-medium text-slate-700">Time Remaining to Submit (due 10:00 IST)</span>
      <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900">{hh}:{mm}:{ss}</span>
    </div>
  );
}
