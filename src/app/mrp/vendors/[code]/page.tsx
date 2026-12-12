import { notFound } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { canSeeVendor } from "@/lib/scope";
import { writeAudit } from "@/lib/audit";
import { AccessDenied, PageHeader } from "@/components/ui";
import { loadVendorProfile, VendorProfileView } from "@/components/screens/vendor-detail";

export default async function Page({ params }: PageProps<"/mrp/vendors/[code]">) {
  const s = await requireRole("MRP");
  const { code } = await params;
  const vendor = await prisma.vendor.findUnique({ where: { vendor_code: decodeURIComponent(code) } });
  if (!vendor) notFound();
  // Blueprint scenario 19: an MRP opening another MRP's vendor is denied.
  if (!(await canSeeVendor(s, vendor.vendor_id))) {
    await writeAudit({ userId: s.userId, role: s.role, portal: "MRP", module: "VENDOR_MONITORING", action: "ACCESS_DENIED", entitySchema: "core", entityTable: "vendor", entityId: vendor.vendor_id, reason: "Vendor not assigned to this MRP" });
    return <AccessDenied message={`Vendor ${vendor.vendor_code} is not assigned to you.`} />;
  }
  const profile = await loadVendorProfile(vendor.vendor_id);
  return (
    <div>
      <PageHeader title={`${vendor.vendor_code} · ${vendor.vendor_name}`} subtitle="Vendor profile and mapped materials. Stock, coverage, L2, KD, checklist and follow-up tabs arrive in phase 5." />
      <VendorProfileView profile={profile!} />
    </div>
  );
}
