import { notFound } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { loadVendorProfile, VendorProfileView } from "@/components/screens/vendor-detail";

export default async function Page({ params }: PageProps<"/chief/vendor-status/[code]">) {
  await requireRole("CHIEF_MRP");
  const { code } = await params;
  const vendor = await prisma.vendor.findUnique({ where: { vendor_code: decodeURIComponent(code) } });
  if (!vendor) notFound();
  const profile = await loadVendorProfile(vendor.vendor_id);
  return (
    <div>
      <PageHeader title={`${vendor.vendor_code} · ${vendor.vendor_name}`} />
      <VendorProfileView profile={profile!} />
    </div>
  );
}
