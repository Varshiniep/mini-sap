// Shared by server and client: the checklist norm rules and the escalation timing text.
// The colour logic mirrors compliance.fn_checklist_indicator in the database, so the
// vendor sees the same red / yellow / green the MRP sees in reporting.fact_checklist_response.

export type NormRule = { red_if_yes?: boolean; actual_gte_plan?: boolean; green_min?: number; yellow_min?: number } | null;
export type Indicator = "GREEN" | "YELLOW" | "RED" | null;

export function checklistIndicator(norm: NormRule, value: { bool?: boolean | null; number?: number | null; plan?: number | null }): Indicator {
  if (!norm) return null;
  if (norm.red_if_yes) return value.bool == null ? null : value.bool ? "RED" : "GREEN";
  if (norm.actual_gte_plan) {
    if (value.number == null || value.plan == null) return null;
    return value.number >= value.plan ? "GREEN" : "RED";
  }
  if (norm.green_min != null) {
    if (value.number == null) return null;
    if (value.number >= norm.green_min) return "GREEN";
    if (norm.yellow_min != null && value.number >= norm.yellow_min) return "YELLOW";
    return "RED";
  }
  return null;
}

export function normText(norm: NormRule, unit?: string | null) {
  if (!norm) return "No norm (recorded only)";
  if (norm.red_if_yes) return "Yes shows red";
  if (norm.actual_gte_plan) return "Actual below plan shows red";
  const u = unit === "DAYS" ? " days" : "";
  if (norm.green_min != null && norm.yellow_min != null) return `${norm.green_min}${u} or more green, ${norm.yellow_min} to under ${norm.green_min} yellow, under ${norm.yellow_min} red`;
  if (norm.green_min != null) return `Below ${norm.green_min}${u} shows red`;
  return "";
}

export const INDICATOR_DOT: Record<string, string> = {
  GREEN: "bg-emerald-500",
  YELLOW: "bg-amber-400",
  RED: "bg-red-600",
};

/** The escalation timing that the database policy enforces (compliance.escalation_policy). */
export const CHECKLIST_TIMING = [
  { at: "Before 10:00", text: "Fill all 15 points and submit." },
  { at: "10:01", text: "Not submitted: the vendor gets an e-mail to complete and submit, and the assigned MRP gets a portal alert." },
  { at: "10:01 to 10:30", text: "Grace period. Submitting now still needs a delay remark." },
  { at: "10:31", text: "Still not submitted: an \"immediate action required\" e-mail goes to the vendor, and the MRP and Chief MRP get portal alerts." },
  { at: "After grace time", text: "Late submission is still accepted with a delay remark. Once submitted, the MRP's alert turns green (\"vendor submitted\")." },
];

export const CHECKLIST_STATUS_LABEL: Record<string, string> = {
  COMPLETED_ON_TIME: "On time",
  COMPLETED_IN_GRACE: "In grace (10:01-10:30)",
  COMPLETED_AFTER_GRACE: "After grace time",
  COMPLETED_LATE: "After grace time",
  MISSED: "Not submitted",
  PENDING: "Pending",
  NOT_APPLICABLE: "Not applicable",
};

export function checklistTone(status: string | null | undefined) {
  switch (status) {
    case "COMPLETED_ON_TIME": return "green";
    case "COMPLETED_IN_GRACE": return "yellow";
    case "COMPLETED_AFTER_GRACE":
    case "COMPLETED_LATE": return "orange";
    case "MISSED": return "red";
    default: return "grey";
  }
}
