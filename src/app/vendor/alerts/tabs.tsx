import Link from "next/link";

/** Alerts & Notifications and Submission History share one menu item; these tabs switch between them. */
export function AlertsHistoryTabs({ active }: { active: "alerts" | "history" }) {
  const tab = (on: boolean) =>
    `rounded-t-md border-b-2 px-4 py-2 text-sm font-medium ${on ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"}`;
  return (
    <nav data-tabs className="mb-4 flex gap-1 border-b border-slate-200">
      <Link href="/vendor/alerts" className={tab(active === "alerts")}>Alerts &amp; Notifications</Link>
      <Link href="/vendor/history" className={tab(active === "history")}>Submission History</Link>
    </nav>
  );
}
