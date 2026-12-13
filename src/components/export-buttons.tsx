"use client";

/** "Print / Save as PDF" (browser print, sidebar hidden), a PDF file download and an Excel (CSV) download link. */
export function ExportButtons({ csvHref, label = "report", pdfHref, pdfLabel = "Download PDF" }: { csvHref?: string; label?: string; pdfHref?: string; pdfLabel?: string }) {
  return (
    <div data-export className="flex flex-wrap items-center gap-2 print:hidden">
      <style>{`@media print { aside, header, nav, form, [data-export] { display: none !important; } main { padding: 0 !important; } }`}</style>
      <button type="button" onClick={() => window.print()} className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
        Print / Save as PDF
      </button>
      {pdfHref && (
        <a href={pdfHref} className="rounded border border-red-600 bg-red-50 px-3 py-1.5 text-sm text-red-800 hover:bg-red-100" download>
          {pdfLabel}
        </a>
      )}
      {csvHref && (
        <a href={csvHref} className="rounded border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-sm text-emerald-800 hover:bg-emerald-100" download>
          Download Excel ({label})
        </a>
      )}
    </div>
  );
}
