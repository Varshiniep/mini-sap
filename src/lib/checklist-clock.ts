import "server-only";
import { getSetting } from "@/lib/settings";

// The checklist alert times (10:01 alert, 10:31 escalation, IST) and a demo switch.
// When the system setting demo.checklist_alerts_now is true, the portal behaves as if
// it is already 10:32 IST today, so the missed-checklist alerts and e-mails appear at
// any time of day. Set it back to false in Admin > System Settings to return to the
// normal 10:00 IST cutoff.
export const DEMO_SETTING = "demo.checklist_alerts_now";
const DEMO_MINUTE = 10 * 60 + 32;

/** Minutes since midnight, IST. */
export function istMinutes(d = new Date()) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).split(":").map(Number);
  return h * 60 + m;
}

export async function checklistDemo() {
  return (await getSetting<unknown>(DEMO_SETTING, false)) === true;
}

/** Minutes since midnight IST for the checklist rules (at least 10:32 in demo mode). */
export async function checklistMinutes() {
  const real = istMinutes();
  return (await checklistDemo()) ? Math.max(real, DEMO_MINUTE) : real;
}

/** The moment the checklist job evaluates (today 10:32 IST in demo mode until that time really passes). */
export async function checklistAsOf(today: string) {
  const now = new Date();
  if (!(await checklistDemo()) || istMinutes(now) >= DEMO_MINUTE) return now;
  return new Date(`${today}T10:32:00+05:30`);
}
