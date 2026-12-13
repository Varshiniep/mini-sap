/** Follow-up issue types (shared by the page and the e-mail form). */
export const ISSUES: { value: string; label: string }[] = [
  { value: "CHECKLIST", label: "Daily checklist not submitted" },
  { value: "DATA_PENDING", label: "FG stock / coverage report not updated" },
  { value: "COVERAGE", label: "FG coverage below the D+2 norm" },
  { value: "FG_SHORTAGE", label: "FG stock shortage (plan revision)" },
  { value: "L2", label: "L2 sub-part shortage" },
  { value: "KD", label: "KD coverage below the 35–45 day norm" },
  { value: "OTHER", label: "Other" },
];
