import type { ReactNode } from "react";
import type { ManagementReport } from "@/lib/chief-management";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1 text-left text-xs font-semibold text-slate-700";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-mgmt-section={id} className="break-inside-avoid rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="mb-2 text-sm font-semibold text-slate-800"><span className="mr-2 inline-block w-5 rounded bg-brand-600 text-center text-white">{id}</span>{title}</h2>
      {children}
    </section>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  if (!rows.length) return <p className="text-sm text-slate-500">None.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr>{head.map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={td}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const B_LABEL: Record<string, string> = {
  vendors: "Vendors", parts: "Allocated parts", fgUpdated: "FG updated", fgPending: "FG pending", red: "Vendors below D+2", orange: "Vendors at D+2", green: "Vendors above D+2",
  notReported: "FG not reported", kdRed: "KD below 35 days", onTime: "Checklist on time", grace: "In grace", after: "After grace time", notSubmitted: "Checklist not submitted",
  stage1: "10:01 alerts", stage2: "10:31 escalations", followupsOpen: "Open follow-ups", reportsIn: "MRP reports submitted", reportsReviewed: "MRP reports reviewed",
};

/** The day-wise management report, sections A to L. Descriptive only: no scores or rankings. */
export function ManagementReportView({ r }: { r: ManagementReport }) {
  return (
    <div data-mgmt-report className="space-y-3">
      <Section id="A" title="Report header">
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-xs text-slate-500">Report date</dt><dd className="font-medium">{fmtDate(r.A.date)}</dd></div>
          <div><dt className="text-xs text-slate-500">Generated</dt><dd className="font-medium">{fmtDateTime(new Date(r.A.generatedAt))}</dd></div>
          <div><dt className="text-xs text-slate-500">Plants</dt><dd className="font-medium">{r.A.plants.join(", ")}</dd></div>
          <div><dt className="text-xs text-slate-500">Prepared by</dt><dd className="font-medium">{r.A.preparedBy}</dd></div>
          <div className="sm:col-span-2 lg:col-span-4"><dt className="text-xs text-slate-500">MRPs</dt><dd className="font-medium">{r.A.mrps.join(" · ")}</dd></div>
        </dl>
      </Section>
      <Section id="B" title="Department summary">
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {Object.entries(r.B).map(([k, v]) => <div key={k} className="rounded border border-slate-100 px-3 py-2"><div className="text-[11px] uppercase tracking-wide text-slate-500">{B_LABEL[k] ?? k}</div><div className="text-lg font-semibold">{v}</div></div>)}
        </div>
      </Section>
      <Section id="C" title="Individual MRP summary">
        <Table head={["MRP", "Vendors", "FG updated", "Red", "Orange", "KD < 35", "Checklist on time", "Not submitted", "10:31", "Daily report"]}
          rows={r.C.map((m) => [`${m.mrp} · ${m.name}`, m.vendors, m.fgUpdated, m.red, m.orange, m.kdRed, m.onTime, m.notSubmitted, m.stage2, m.report])} />
      </Section>
      <Section id="D" title="Material risk summary">
        <p className="mb-2 text-sm text-slate-700">{r.D.red} parts below D+2 and {r.D.orange} parts at D+2. Lowest coverage first:</p>
        <Table head={["Vendor", "MRP", "Material", "Plant / shop", "Stock", "3-day requirement", "Coverage"]}
          rows={r.D.top.map((t) => [t.vendor, t.mrp, t.material, `${t.plant} ${t.shop}`, t.stock === null ? "-" : fmtQty(t.stock), fmtQty(t.requirement), t.coverage])} />
      </Section>
      <Section id="E" title="15-parameter checklist">
        <div className="grid gap-3 lg:grid-cols-2">
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">Not submitted ({r.E.notSubmitted.length})</h3><Table head={["Vendor", "MRP"]} rows={r.E.notSubmitted.map((v) => [v.vendor, v.mrp])} /></div>
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">Submitted late ({r.E.late.length})</h3><Table head={["Vendor", "MRP", "Submitted", "Delay reason"]} rows={r.E.late.map((v) => [v.vendor, v.mrp, v.at, v.reason ?? ""])} /></div>
        </div>
      </Section>
      <Section id="F" title="10:01 alerts and 10:31 escalations">
        <div className="grid gap-3 lg:grid-cols-2">
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">10:01 alerts ({r.F.stage1.length})</h3><Table head={["Vendor", "MRP", "Time"]} rows={r.F.stage1.map((v) => [v.vendor, v.mrp, v.at])} /></div>
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">10:31 escalations ({r.F.stage2.length})</h3><Table head={["Vendor", "MRP", "Time"]} rows={r.F.stage2.map((v) => [v.vendor, v.mrp, v.at])} /></div>
        </div>
      </Section>
      <Section id="G" title="14-day observations">
        <p className="mb-2 text-sm text-slate-700">Over the {r.G.days} days before this report, {r.G.onTimeShare} of checklists were on time; {r.G.stage1} 10:01 alerts and {r.G.stage2} 10:31 escalations were raised.</p>
        <div className="grid gap-3 lg:grid-cols-2">
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">Vendors that missed the checklist on 2+ days</h3><Table head={["Vendor", "Days missed"]} rows={r.G.repeatMissed.map((m) => [m.vendor, m.days])} /></div>
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">Parameters red for the same vendor on 3+ days</h3><Table head={["Parameter", "Vendors"]} rows={r.G.repeatParams.map((p) => [p.parameter, p.vendors])} /></div>
        </div>
      </Section>
      <Section id="H" title="Production plan change summary">
        <Table head={["Change", "Plan", "Revised", "Status", "Lines", "Vendors", "Materials", "Net change"]} rows={r.H.map((h) => [h.code, h.plan, h.revised, h.status, h.lines, h.vendors, h.materials, fmtQty(h.net)])} />
      </Section>
      <Section id="I" title="Feasibility results">
        <p className="text-sm text-slate-700">Feasible {r.I.feasible} · with monitoring {r.I.monitoring} · after replenishment {r.I.afterReplenishment} · not feasible {r.I.notFeasible} · not investigated {r.I.notInvestigated}. Reviewed {r.I.reviewed}, pending review {r.I.pending}.</p>
      </Section>
      <Section id="J" title="Management observations">
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{r.J.map((o) => <li key={o}>{o}</li>)}</ul>
      </Section>
      <Section id="K" title="Comparison with the previous day">
        <Table head={["Figure", "This day", "Previous day", "Change"]} rows={r.K.map((k) => [k.label, k.today, k.previous, k.today === k.previous ? "same" : `${k.today > k.previous ? "+" : ""}${k.today - k.previous}`])} />
      </Section>
      <Section id="L" title="Conclusion">
        <p className="text-sm text-slate-800">{r.L.conclusion}</p>
        {r.L.remarks && <p className="mt-2 text-sm text-slate-700"><span className="font-semibold">Chief MRP remarks:</span> {r.L.remarks}</p>}
      </Section>
    </div>
  );
}
