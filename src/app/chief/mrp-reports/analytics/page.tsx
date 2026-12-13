import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";

/** MRP analytics now open on the Individual MRP Reports page (choose the MRP in the dropdown). */
export default async function Page({ searchParams }: PageProps<"/chief/mrp-reports/analytics">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const p = new URLSearchParams();
  for (const k of ["mrp", "date", "days", "vendor"]) if (sp[k]) p.set(k, sp[k]!);
  redirect(`/chief/mrp-reports?${p}`);
}
