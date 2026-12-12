import { requireRole } from "@/lib/dal";
import { PlannedScreen } from "@/components/screens/placeholder";

export default async function Page({ params }: PageProps<"/chief/[...slug]">) {
  await requireRole("CHIEF_MRP");
  const { slug } = await params;
  return <PlannedScreen role="CHIEF_MRP" slug={slug} />;
}
