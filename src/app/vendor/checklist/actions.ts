"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { createSubmission, explainDbError, lateness, text, type SubmitState } from "@/lib/submissions";

const fail = (error: string, needsDelayReason = false): SubmitState => ({ ok: false, error, needsDelayReason, at: Date.now() });

/** Parses one answer into the typed column the database expects (compliance.fn_check_response_type). */
function parse(type: string, raw: string | null, options: string[] | null, rawPlan: string | null) {
  const v = raw?.trim() ?? "";
  if (type === "PLAN_ACTUAL") {
    const pv = rawPlan?.trim() ?? "";
    if (v === "" && pv === "") return { empty: true } as const;
    const a = Number(v), pl = Number(pv);
    if (v === "" || pv === "" || !Number.isFinite(a) || !Number.isFinite(pl)) return { error: "enter both plan and actual" } as const;
    if (a < 0 || pl < 0) return { error: "plan and actual cannot be negative" } as const;
    return { number: a, plan: pl } as const;
  }
  if (v === "") return { empty: true } as const;
  switch (type) {
    case "YES_NO":
    case "CHECKBOX_ISSUE":
      if (v !== "true" && v !== "false") return { error: "choose an option" } as const;
      return { bool: v === "true" } as const;
    case "NUMBER":
    case "PERCENTAGE": {
      const n = Number(v);
      if (!Number.isFinite(n)) return { error: "enter a number" } as const;
      if (type === "PERCENTAGE" && (n < 0 || n > 100)) return { error: "enter 0 to 100" } as const;
      return { number: n } as const;
    }
    case "DATE":
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: "enter a date" } as const;
      return { date: v } as const;
    case "SELECT":
      if (options && !options.includes(v)) return { error: "choose an option" } as const;
      return { text: v.slice(0, 1000) } as const;
    default:
      return { text: v.slice(0, 1000) } as const;
  }
}

export async function submitChecklist(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const date = businessToday();
  const template = await prisma.checklist_template.findFirst({
    where: { is_active: true, template_code: "DAILY_CHECKLIST" },
    include: { checklist_parameter: { orderBy: { sequence_no: "asc" } } },
  });
  if (!template) return fail("No active checklist template is loaded.");

  const answers: { p: (typeof template.checklist_parameter)[number]; r: ReturnType<typeof parse>; remarks: string | null }[] = [];
  const missing: string[] = [];
  for (const p of template.checklist_parameter) {
    const r = parse(p.response_type, fd.get(`p.${p.checklist_parameter_id}`) as string | null, (p.response_options as string[] | null) ?? null,
      fd.get(`plan.${p.checklist_parameter_id}`) as string | null);
    if ("error" in r) return fail(`${p.parameter_code}: ${r.error}.`);
    if ("empty" in r && p.is_mandatory) missing.push(p.parameter_code);
    answers.push({ p, r, remarks: text(fd.get(`r.${p.checklist_parameter_id}`)) });
  }
  // All mandatory points must be answered (the 15 HMIL points are all mandatory). The database
  // enforces the same rule at commit (vendor_ops.trg_checklist_complete).
  if (missing.length) return fail(`Answer all ${template.checklist_parameter.length} points before submitting. Missing: ${missing.join(", ")}.`);
  // Remarks are only asked for after 10:00 when today's checklist has not been sent yet;
  // then every point needs a remark, and they also serve as the delay reason.
  const late = (await lateness(session.vendorId!, "CHECKLIST", date)).late;
  if (late) {
    const noRemark = answers.filter((x) => !x.remarks).map((x) => x.p.parameter_code);
    if (noRemark.length) return fail(`It is past 10:00. Fill in the remarks for every point before submitting. Missing: ${noRemark.join(", ")}.`);
  } else {
    for (const x of answers) x.remarks = null;
  }
  const delayReason = late
    ? (text(fd.get("delayReason"), 500) ?? answers.map((x) => `${x.p.parameter_code}: ${x.remarks}`).join("; ").slice(0, 500))
    : null;

  try {
    const res = await createSubmission({
      session, module: "CHECKLIST", date, delayReason, checklistTemplateId: template.checklist_template_id,
      idempotencyKey: text(fd.get("idempotencyKey"), 100),
      insertRows: async (tx, sid) => {
        for (const { p, r, remarks } of answers) {
          if ("empty" in r) continue;
          await tx.$executeRaw`
            INSERT INTO compliance.checklist_response
              (submission_id, vendor_id, checklist_parameter_id, response_bool, response_number, response_plan_number, response_text, response_date, remarks)
            VALUES (${sid}::uuid, ${session.vendorId}::uuid, ${p.checklist_parameter_id}::uuid,
                    ${"bool" in r ? r.bool : null}, ${"number" in r ? r.number : null}, ${"plan" in r ? r.plan : null}, ${"text" in r ? r.text : null},
                    ${"date" in r ? r.date : null}::date, ${remarks})`;
        }
        return answers.length;
      },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: `Checklist submitted (version ${res.version_no}${res.is_late ? ", recorded as late" : ""}). Your MRP's alert, if any, now shows "vendor submitted".`, at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}
