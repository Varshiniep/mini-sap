import { requireRole } from "@/lib/dal";
import { ProductionPlanScreen } from "@/components/screens/production-plan";

export default async function Page({ searchParams }: PageProps<"/planning/production-plan">) {
  const session = await requireRole("PLANNING");
  const params = (await searchParams) as Record<string, string | undefined>;
  return <ProductionPlanScreen session={session} params={params} basePath="/planning/production-plan" />;
}
