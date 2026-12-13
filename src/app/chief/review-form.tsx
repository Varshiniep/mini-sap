/** Small inline review form used for MRP reports and feasibility checks. */
export function ReviewForm({ id, action, label = "Review", investigate = false }: { id: string; action: (fd: FormData) => Promise<void>; label?: string; investigate?: boolean }) {
  return (
    <form action={action} className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <input type="hidden" name="id" value={id} />
      <input name="comment" maxLength={4000} placeholder="Comment (required for clarification)" className="w-72 rounded border border-slate-300 px-2 py-1" />
      <button name="decision" value="REVIEWED" className="rounded bg-emerald-600 px-2 py-1 text-white hover:bg-emerald-700">{label}: accept</button>
      <button name="decision" value="CLARIFICATION_REQUESTED" className="rounded bg-red-600 px-2 py-1 text-white hover:bg-red-700">Ask for clarification</button>
      {investigate && <button name="decision" value="FURTHER_INVESTIGATION" className="rounded bg-amber-600 px-2 py-1 text-white hover:bg-amber-700">Request further investigation</button>}
    </form>
  );
}
