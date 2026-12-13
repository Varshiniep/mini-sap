import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { qs } from "@/lib/format";

/** The FG coverage report is now part of the Consolidated MRP Reports page. */
export default async function Page({ searchParams }: PageProps<"/chief/fg-coverage">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  redirect(`/chief/consolidated${qs({ date: sp.date, mrp: sp.mrp, vendor: sp.vendor }, {})}#fg-coverage`);
}
