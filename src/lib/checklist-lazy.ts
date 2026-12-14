import "server-only";
import { runChecklistJob } from "@/lib/checklist-job";

// On hosts without a long-running server (Vercel), the in-process timer does not run.
// So the portal pages run the checklist job themselves after 10:01 IST, at most every
// 2 minutes per server instance. The job is idempotent, so overlapping runs are safe.
const g = globalThis as unknown as { __checklistLazyAt?: number };

function istMinute() {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
  return Number(p.find((x) => x.type === "hour")?.value) * 60 + Number(p.find((x) => x.type === "minute")?.value);
}

export async function ensureChecklistJob() {
  if (process.env.CHECKLIST_TIMER === "off") return;
  if (istMinute() < 10 * 60 + 1) return;
  const now = Date.now();
  if (now - (g.__checklistLazyAt ?? 0) < 120_000) return;
  g.__checklistLazyAt = now;
  try {
    await runChecklistJob();
  } catch (e) {
    console.error("[checklist-lazy] run failed", e);
  }
}
