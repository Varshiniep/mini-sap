import "server-only";
import { cookies } from "next/headers";
import type { PortalRole } from "@/lib/portals";
import { SESSION_COOKIE as COOKIE, decrypt, encrypt } from "@/lib/session-cookie";

// Stateless session stored in an HTTP-only, signed cookie.
export type SessionPayload = {
  userId: string;
  loginId: string;
  fullName: string;
  role: PortalRole;
  vendorId: string | null;
  mrpId: string | null;
  expiresAt: string;
};


export async function createSession(data: Omit<SessionPayload, "expiresAt">, timeoutMinutes: number) {
  const expires = new Date(Date.now() + timeoutMinutes * 60_000);
  const token = await encrypt({ ...data, expiresAt: expires.toISOString() }, timeoutMinutes);
  const store = await cookies();
  store.set(COOKIE, token, {
    httpOnly: true,
    // Set SESSION_COOKIE_SECURE=false only to demo over plain http on a LAN address.
    secure: process.env.NODE_ENV === "production" && process.env.SESSION_COOKIE_SECURE !== "false",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function readSession() {
  const store = await cookies();
  return decrypt(store.get(COOKIE)?.value);
}

export async function deleteSession() {
  const store = await cookies();
  store.delete(COOKIE);
}

export { COOKIE as SESSION_COOKIE, decrypt };
