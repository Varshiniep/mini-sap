import { requireRole } from "@/lib/dal";
import { PlannedScreen } from "@/components/screens/placeholder";

export default async function Page({ params }: PageProps<"/vendor/[...slug]">) {
  await requireRole("VENDOR");
  const { slug } = await params;
  return <PlannedScreen role="VENDOR" slug={slug} />;
}
