import { redirect } from "next/navigation";
import { getSession } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";

export default async function Home() {
  const s = await getSession();
  redirect(s ? PORTALS[s.role].base : "/login");
}
