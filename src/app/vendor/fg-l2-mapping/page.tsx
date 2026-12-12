import { redirect } from "next/navigation";

// FG-to-L2 Mapping is now part of L2 Sub-Part Stock Availability.
export default function Page() {
  redirect("/vendor/l2-stock");
}
