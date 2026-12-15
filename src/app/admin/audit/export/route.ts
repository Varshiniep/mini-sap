import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { pickDate } from "@/lib/format";
import { activityLog, fmtStamp, CATEGORIES } from "@/lib/activity-log";

const MAX_ROWS = 50000;
const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** Excel (CSV) download of the Admin activity log, with the same filters as the page (up to 50,000 rows). */
export async function GET(req: Request) {
  await requireRole("ADMIN");
  const p = new URL(req.url).searchParams;
  const today = businessToday();
  const from = pickDate(p.get("from") ?? undefined, today);
  const toRaw = pickDate(p.get("to") ?? undefined, today);
  const to = toRaw < from ? from : toRaw;
  const category = p.get("category") ?? "";
  const { rows } = await activityLog({
    from, to, category: category in CATEGORIES ? category : "", role: p.get("role") ?? "", user: (p.get("user") ?? "").trim(),
    result: p.get("result") ?? "", q: (p.get("q") ?? "").trim(),
  }, MAX_ROWS);
  const head = ["Time (IST)", "Type", "Who", "Name", "Role", "Action", "On / to", "Details", "Result", "IP", "Source table"];
  const body = rows.map((r) => [fmtStamp(r.at), CATEGORIES[r.category], r.actor ?? "system", r.actor_name, r.role, r.action, r.target, r.details, r.result, r.ip, r.source]);
  const csv = "﻿" + [head, ...body].map((r) => r.map(cell).join(",")).join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="audit-log-${from}-to-${to}.csv"` } });
}
