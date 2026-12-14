"use client";

import { useEffect, useState } from "react";

/** Shows a red pop-up; call from any entry cell when a value is below the requirement. */
export function shortAlert(message: string) {
  window.dispatchEvent(new CustomEvent("short-alert", { detail: message }));
}

/** Place once on a page: renders the red pop-up for a few seconds. */
export function ShortAlertHost() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      setMsg((e as CustomEvent<string>).detail);
      if (t) clearTimeout(t);
      t = setTimeout(() => setMsg(null), 4500);
    };
    window.addEventListener("short-alert", on);
    return () => { window.removeEventListener("short-alert", on); if (t) clearTimeout(t); };
  }, []);
  if (!msg) return null;
  return (
    <div role="alert" data-short-alert className="fixed right-6 top-20 z-50 max-w-sm rounded-lg border border-red-300 bg-red-600 px-4 py-3 text-sm font-medium text-white shadow-lg">
      <div className="flex items-start gap-3">
        <span aria-hidden>⚠</span>
        <span className="flex-1">{msg}</span>
        <button type="button" onClick={() => setMsg(null)} className="text-white/80 hover:text-white" aria-label="Close">×</button>
      </div>
    </div>
  );
}
