import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, scopedVendors } from "@/lib/scope";
import { lastWorkingDay } from "@/lib/mrp-fg-coverage";
import { pickDate } from "@/lib/format";
import { pdfResponse } from "@/lib/pdf";
import { dailyReportPdf } from "@/lib/report-pdfs";

/** PDF download of the MRP Daily Report (vendor stock coverage status, SOP and sign-off). */
export async function GET(req: Request) {
  const s = await requireRole("MRP");
  const url = new URL(req.url);
  const date = pickDate(url.searchParams.get("date") ?? undefined, await lastWorkingDay(businessToday()));
  const { ids } = await scopedVendors(s);
  const mrp = s.mrpId ? await prisma.mrp.findUnique({ where: { mrp_id: s.mrpId } }) : null;
  const buf = await dailyReportPdf({ vendorIds: ids, mrpLabel: mrp ? `${mrp.mrp_code} ${mrp.mrp_name}` : s.fullName, date, userName: s.fullName });
  return pdfResponse(buf, `mrp-daily-report-${mrp?.mrp_code ?? "mrp"}-${date}.pdf`);
}
