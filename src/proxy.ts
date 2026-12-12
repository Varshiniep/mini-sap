import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, decrypt } from "@/lib/session-cookie";
import { PORTALS } from "@/lib/portals";

// Optimistic routing only: no valid session -> /login; wrong portal -> own
// portal. Real authorisation still happens in the data-access layer
// (src/lib/dal.ts) on every page and server action.
export async function proxy(req: NextRequest) {
  const session = await decrypt(req.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return NextResponse.redirect(new URL("/login", req.url));
  const home = PORTALS[session.role]?.base;
  if (home && !req.nextUrl.pathname.startsWith(home)) return NextResponse.redirect(new URL(home, req.url));
  return NextResponse.next();
}

export const config = {
  matcher: ["/vendor/:path*", "/mrp/:path*", "/chief/:path*", "/admin/:path*", "/planning/:path*"],
};
