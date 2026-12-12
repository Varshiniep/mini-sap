import { requireRole } from "@/lib/dal";
import { ProfileScreen } from "@/components/screens/profile";

export default async function Page() {
  const session = await requireRole("PLANNING");
  return <ProfileScreen session={session} />;
}
