import { requireRole } from "@/lib/dal";
import { ProfileScreen } from "@/components/screens/profile";

export default async function Page() {
  const session = await requireRole("CHIEF_MRP");
  return <ProfileScreen session={session} />;
}
