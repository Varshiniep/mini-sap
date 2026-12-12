import { requireRole } from "@/lib/dal";
import { PlannedScreen } from "@/components/screens/placeholder";

export default async function Page({ params }: PageProps<"/planning/[...slug]">) {
  await requireRole("PLANNING");
  const { slug } = await params;
  return <PlannedScreen role="PLANNING" slug={slug} />;
}
