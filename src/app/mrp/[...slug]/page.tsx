import { requireRole } from "@/lib/dal";
import { PlannedScreen } from "@/components/screens/placeholder";

export default async function Page({ params }: PageProps<"/mrp/[...slug]">) {
  await requireRole("MRP");
  const { slug } = await params;
  return <PlannedScreen role="MRP" slug={slug} />;
}
