import "server-only";
import { prisma } from "@/lib/db";
import type { SessionPayload } from "@/lib/session";

/** Today's business date in the configured time zone (IST), as yyyy-mm-dd. */
export function businessToday(tz = "Asia/Kolkata") {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** Vendors currently assigned to an MRP (effective-dated, blueprint 5.4). */
export async function assignedVendorIds(mrpId: string, onDate = businessToday()) {
  const d = new Date(onDate);
  const rows = await prisma.mrp_vendor_assignment.findMany({
    where: {
      mrp_id: mrpId,
      status: "ACTIVE",
      effective_from: { lte: d },
      OR: [{ effective_to: null }, { effective_to: { gte: d } }],
    },
    select: { vendor_id: true },
  });
  return rows.map((r) => r.vendor_id);
}

/**
 * Vendor IDs this session may see, or null for "all vendors".
 * Vendor -> own vendor only. MRP -> assigned vendors only. Chief/Planning/Admin -> all.
 */
export async function visibleVendorIds(s: SessionPayload): Promise<string[] | null> {
  if (s.role === "VENDOR") return s.vendorId ? [s.vendorId] : [];
  if (s.role === "MRP") return s.mrpId ? assignedVendorIds(s.mrpId) : [];
  return null;
}

export async function canSeeVendor(s: SessionPayload, vendorId: string) {
  const ids = await visibleVendorIds(s);
  return ids === null || ids.includes(vendorId);
}

/**
 * Vendors this session may see, as rows for a filter, plus the IDs after an optional
 * ?vendor=CODE filter. A code outside the session's scope gives no vendors (never widens).
 */
export async function scopedVendors(s: SessionPayload, vendorCode?: string | string[]) {
  const ids = await visibleVendorIds(s);
  const vendors = await prisma.vendor.findMany({
    where: { account_status: "ACTIVE", ...(ids ? { vendor_id: { in: ids } } : {}) },
    select: { vendor_id: true, vendor_code: true, vendor_name: true },
    orderBy: { vendor_code: "asc" },
  });
  const code = Array.isArray(vendorCode) ? vendorCode[0] : vendorCode;
  const picked = code ? vendors.filter((v) => v.vendor_code === code) : vendors;
  return { vendors, ids: picked.map((v) => v.vendor_id), code: code && picked.length ? code : undefined };
}
