"use client";

import { useActionState, useState } from "react";
import { sendFollowupEmail, type FuState } from "./actions";
import { ISSUES } from "./issues";

const cls = "rounded border border-slate-300 px-2 py-1 text-sm";

export type FuVendor = {
  vendor_id: string; vendor_code: string; vendor_name: string; email: string | null;
  fgDays: number | null; kdDays: number | null; hasKd: boolean; fgUpdated: boolean; checklist: string;
};


function draft(issue: string, v: FuVendor | undefined, day: string) {
  const name = v ? `${v.vendor_code} (${v.vendor_name})` : "your company";
  switch (issue) {
    case "CHECKLIST":
      return { subject: `Daily checklist for ${day} not submitted – ${v?.vendor_code ?? ""}`.trim(),
        body: `The daily 15-point checklist for ${day} from ${name} has not been submitted. It is due by 10:00 IST every working day.\n- Submit the checklist in the HMI portal immediately, with a delay remark.\n- Confirm the reason for the delay and the action taken so it does not repeat.` };
    case "DATA_PENDING":
      return { subject: `FG stock details not updated for ${day} – ${v?.vendor_code ?? ""}`.trim(),
        body: `The FG Stock Details and FG Stock Coverage Report for ${day} have not been updated by ${name} in the HMI portal.\n- Update today's FG stock and coverage days immediately.\n- Without this update we cannot check your stock against the production plan.` };
    case "COVERAGE":
      return { subject: `FG stock coverage below norm – ${v?.vendor_code ?? ""}`.trim(),
        body: `Your FG stock coverage${v?.fgDays !== null && v?.fgDays !== undefined ? ` is D+${v.fgDays}` : ""}, below the minimum norm of D+2.\n- Share your recovery plan and the expected replenishment date and quantity.\n- Confirm the parts that are at D+1 or below and the action taken for each.` };
    case "FG_SHORTAGE":
      return { subject: `FG stock shortage against the production plan – ${v?.vendor_code ?? ""}`.trim(),
        body: `Your FG stock does not cover the production plan.\n- Revise your production plan to meet the requirement.\n- Share the revised plan and the supply commitment for the next 3 days.` };
    case "L2":
      return { subject: `L2 sub-part shortage – ${v?.vendor_code ?? ""}`.trim(),
        body: `Your L2 sub-part stock is below the required quantity.\n- Share the expected replenishment date and quantity for each short sub-part.\n- Confirm the impact on FG supply, if any.` };
    case "KD":
      return { subject: `KD part coverage below norm – ${v?.vendor_code ?? ""}`.trim(),
        body: `Your KD part coverage${v?.kdDays !== null && v?.kdDays !== undefined ? ` is ${v.kdDays} days` : ""}, below the norm of 35 to 45 days.\n- Share the shipment details (ETD, ETA to Chennai, route) for the in-transit quantity.\n- Confirm the action to bring the coverage back to the norm.` };
    default:
      return { subject: "", body: "" };
  }
}

export function SendEmailForm({ vendors, preset, day }: { vendors: FuVendor[]; preset?: { vendor?: string; category?: string }; day: string }) {
  const [state, action, pending] = useActionState<FuState, FormData>(sendFollowupEmail, undefined);
  const first = vendors.find((v) => v.vendor_code === preset?.vendor);
  const firstIssue = ISSUES.some((i) => i.value === preset?.category) ? preset!.category! : "CHECKLIST";
  const [vendorId, setVendorId] = useState(first?.vendor_id ?? "");
  const [issue, setIssue] = useState(firstIssue);
  const [text, setText] = useState(() => draft(firstIssue, first, day));
  const v = vendors.find((x) => x.vendor_id === vendorId);
  const redo = (nextIssue: string, nextVendor: FuVendor | undefined) => setText(draft(nextIssue, nextVendor, day));

  return (
    <form action={action} className="grid gap-3 text-sm md:grid-cols-3" data-followup-form>
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Vendor
        <select name="vendor" required value={vendorId} onChange={(e) => { setVendorId(e.target.value); redo(issue, vendors.find((x) => x.vendor_id === e.target.value)); }} className={cls}>
          <option value="">Choose…</option>{vendors.map((x) => <option key={x.vendor_id} value={x.vendor_id}>{x.vendor_code} · {x.vendor_name}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Issue
        <select name="category" value={issue} onChange={(e) => { setIssue(e.target.value); redo(e.target.value, v); }} className={cls}>
          {ISSUES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">To
        <input readOnly value={v ? (v.email ?? "No e-mail on file") : ""} className={`${cls} bg-slate-50`} data-to />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-500 md:col-span-2">Subject
        <input name="subject" required maxLength={200} value={text.subject} onChange={(e) => setText({ ...text, subject: e.target.value })} className={cls} />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">Resolve by
        <input type="date" name="expected" className={cls} />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-slate-500 md:col-span-3">Points to mention
        <textarea name="description" required rows={6} maxLength={2000} value={text.body} onChange={(e) => setText({ ...text, body: e.target.value })} className={cls} />
      </label>
      <div className="flex items-center gap-3 md:col-span-3">
        <button disabled={pending || !v?.email} className="rounded-md bg-brand-600 px-4 py-1.5 text-white hover:bg-brand-700 disabled:opacity-60">{pending ? "Sending…" : "Send e-mail"}</button>
        <span className="text-xs text-slate-500">The e-mail goes to the vendor straight away and the follow-up is saved below.</span>
        {state && <span role={state.ok ? "status" : "alert"} className={state.ok ? "text-emerald-700" : "text-red-700"}>{state.message}</span>}
      </div>
    </form>
  );
}
