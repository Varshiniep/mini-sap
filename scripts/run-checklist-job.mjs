// Calls the checklist timer once: `npm run job:checklist`.
// Schedule it at 10:01 and 10:31 IST (Windows Task Scheduler, cron) if the app's own
// timer is turned off or the server is not always running at those times.
import "dotenv/config";

const url = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "") + "/api/jobs/checklist";
const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` } });
const body = await res.text();
console.log(res.status, body);
process.exit(res.ok ? 0 : 1);
