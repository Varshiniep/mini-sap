import { requireRole } from "@/lib/dal";
import { PlannedScreen } from "@/components/screens/placeholder";

export default async function Page({ params }: PageProps<"/admin/[...slug]">) {
  await requireRole("ADMIN");
  const { slug } = await params;
  return <PlannedScreen role="ADMIN" slug={slug} />;
}
