"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { createSubmission, explainDbError, lateness, text, type SubmitState } from "@/lib/submissions";

const fail = (error: string, needsDelayReason = false): SubmitState => ({ ok: false, error, needsDelayReason, at: Date.now() });

/** Parses one answer into the typed column the database expects (compliance.fn_check_response_type). */
function parse(type: string, raw: string | null, options: string[] | null) {
  const v = raw?.trim() ?? "";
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
    const r = parse(p.response_type, fd.get(`p.${p.checklist_parameter_id}`) as string | null, (p.response_options as string[] | null) ?? null);
    if ("error" in r) return fail(`${p.parameter_code}: ${r.error}.`);
    if ("empty" in r && p.is_mandatory) missing.push(p.parameter_code);
    answers.push({ p, r, remarks: text(fd.get(`r.${p.checklist_parameter_id}`)) });
  }
  // Partial checklists are accepted and stored (the escalation logic reports the missing items),
  // but warn the vendor in the result message.
  const delayReason = text(fd.get("delayReason"), 500);
  if ((await lateness(session.vendorId!, "CHECKLIST", date)).late && !delayReason) return fail("The checklist is late. Enter a delay reason to submit it.", true);

  try {
    const res = await createSubmission({
      session, module: "CHECKLIST", date, delayReason, checklistTemplateId: template.checklist_template_id,
      idempotencyKey: text(fd.get("idempotencyKey"), 100),
      insertRows: async (tx, sid) => {
        for (const { p, r, remarks } of answers) {
          await tx.$executeRaw`
            INSERT INTO compliance.checklist_response
              (submission_id, vendor_id, checklist_parameter_id, response_bool, response_number, response_text, response_date, remarks)
            VALUES (${sid}::uuid, ${session.vendorId}::uuid, ${p.checklist_parameter_id}::uuid,
                    ${"bool" in r ? r.bool : null}, ${"number" in r ? r.number : null}, ${"text" in r ? r.text : null},
                    ${"date" in r ? r.date : null}::date, ${remarks})`;
        }
        return answers.length;
      },
    });
    revalidatePath("/vendor", "layout");
    const base = `Checklist submitted (version ${res.version_no}${res.is_late ? ", recorded as late" : ""}).`;
    return { ok: true, message: missing.length ? `${base} Still unanswered: ${missing.join(", ")}.` : base, at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}
