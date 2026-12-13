import { timingSafeEqual } from "node:crypto";
import { runChecklistJob } from "@/lib/checklist-job";

// Runs the checklist timer once. Call it at 10:01 and 10:31 IST from any scheduler
// (Windows Task Scheduler via `npm run job:checklist`, cron, a hosted scheduler).
// The app also runs it by itself while the server is up (src/instrumentation.ts).
// Protected by CRON_SECRET: send "Authorization: Bearer <CRON_SECRET>".

function authorised(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function handle(req: Request) {
  if (!authorised(req)) return Response.json({ error: "unauthorised" }, { status: 401 });
  try {
    return Response.json(await runChecklistJob());
  } catch (e) {
    console.error("[checklist-job]", e);
    return Response.json({ error: "job failed" }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
