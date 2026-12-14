import "server-only";
import { runChecklistJob } from "@/lib/checklist-job";
import { checklistMinutes } from "@/lib/checklist-clock";

// On hosts without a long-running server (Vercel), the in-process timer does not run.
// So the portal pages run the checklist job themselves after 10:01 IST, at most every
// 2 minutes per server instance. The job is idempotent, so overlapping runs are safe.
// In demo mode (system setting demo.checklist_alerts_now) it runs at any time of day.
const g = globalThis as unknown as { __checklistLazyAt?: number };

export async function ensureChecklistJob() {
  if (process.env.CHECKLIST_TIMER === "off") return;
  const now = Date.now();
  if (now - (g.__checklistLazyAt ?? 0) < 120_000) return;
  g.__checklistLazyAt = now;
  try {
    if ((await checklistMinutes()) < 10 * 60 + 1) return;
    await runChecklistJob();
  } catch (e) {
    console.error("[checklist-lazy] run failed", e);
  }
}
