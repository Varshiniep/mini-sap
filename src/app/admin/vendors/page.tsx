import { redirect } from "next/navigation";

// Vendor, allocation and MRP-vendor assignment screens are not part of the Admin portal.
// Vendor update status is in the Chief MRP portal (Vendor Update Status).
export default function Page() {
  redirect("/admin");
}
