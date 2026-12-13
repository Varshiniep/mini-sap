// Starts the in-process checklist timer when the Node.js server starts.
// It runs the checklist job at 10:01 and 10:31 IST, then every 5 minutes until 23:55 so
// that late submissions close alerts and a failed e-mail is retried. The job itself is
// idempotent (the database creates each escalation once), so an external scheduler
// calling /api/jobs/checklist at the same time is safe. Set CHECKLIST_TIMER=off to disable.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.CHECKLIST_TIMER === "off") return;
  const g = globalThis as unknown as { __checklistTimer?: NodeJS.Timeout };
  if (g.__checklistTimer) return;

  const { runChecklistJob } = await import("./lib/checklist-job");
  const istMinute = () => {
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
    const h = Number(p.find((x) => x.type === "hour")?.value), m = Number(p.find((x) => x.type === "minute")?.value);
    return h * 60 + m;
  };
  let last = -1;
  const tick = async () => {
    const t = istMinute();
    if (t === last) return;
    last = t;
    const due = t === 10 * 60 + 1 || t === 10 * 60 + 31 || (t > 10 * 60 + 1 && t % 5 === 0);
    if (!due) return;
    try {
      const r = await runChecklistJob();
      if (t === 601 || t === 631 || ("sent" in r && (r.sent || r.failed))) console.log("[checklist-timer]", JSON.stringify(r));
    } catch (e) {
      console.error("[checklist-timer] run failed", e);
    }
  };
  g.__checklistTimer = setInterval(tick, 20_000);
  g.__checklistTimer.unref?.();
  console.log("[checklist-timer] started: runs at 10:01 and 10:31 IST, then every 5 minutes");
}
