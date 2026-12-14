import "server-only";
import { getSetting } from "@/lib/settings";

// The checklist alert times (10:01 alert, 10:31 escalation, IST) and a demo switch.
// When the system setting demo.checklist_alerts_now is true, the portal behaves as if
// it is already 11:15 IST today, so the missed-checklist alerts and e-mails appear at
// any time of day. Set it back to false in Admin > System Settings to return to the
// normal 10:00 IST cutoff.
export const DEMO_SETTING = "demo.checklist_alerts_now";
const DEMO_MINUTE = 11 * 60 + 15;   // 11:15 IST: after the 10:01 alert, the 10:31 escalation and some late submissions

/** Minutes since midnight, IST. */
export function istMinutes(d = new Date()) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).split(":").map(Number);
  return h * 60 + m;
}

export async function checklistDemo() {
  return (await getSetting<unknown>(DEMO_SETTING, false)) === true;
}

/** Minutes since midnight IST for the checklist rules (at least 11:15 in demo mode). */
export async function checklistMinutes() {
  const real = istMinutes();
  return (await checklistDemo()) ? Math.max(real, DEMO_MINUTE) : real;
}

/** The moment the checklist job evaluates (today 11:15 IST in demo mode until that time really passes). */
export async function checklistAsOf(today: string) {
  const now = new Date();
  if (!(await checklistDemo()) || istMinutes(now) >= DEMO_MINUTE) return now;
  const hh = String(Math.floor(DEMO_MINUTE / 60)).padStart(2, "0"), mm = String(DEMO_MINUTE % 60).padStart(2, "0");
  return new Date(`${today}T${hh}:${mm}:00+05:30`);
}

/** How far the demo clock is ahead of the real clock (0 when demo mode is off). */
export async function checklistOffsetMs(today: string) {
  const now = Date.now();
  return (await checklistAsOf(today)).getTime() - now;
}
