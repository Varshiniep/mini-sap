import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { readSession } from "@/lib/session";
import { PORTALS, type PortalRole } from "@/lib/portals";

// Data-access-layer guard. Every page and server action calls this; the proxy
// only does an optimistic cookie check.
export const getSession = cache(async () => readSession());

export async function requireSession() {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export async function requireRole(...roles: PortalRole[]) {
  const s = await requireSession();
  if (!roles.includes(s.role)) {
    // Signed in but wrong portal: send them home rather than leak anything.
    redirect(PORTALS[s.role].base);
  }
  return s;
}

