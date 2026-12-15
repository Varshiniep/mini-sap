import type { Metadata } from "next";
import { Suspense } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vyantra",
  description: "Vyantra · Material Control Monitoring and Automation System (prototype, mock data)",
};

// Every screen depends on the signed-in user, so pages render per request.
// The Suspense boundary lets Next.js stream them (Cache Components is on).
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">
        <Suspense fallback={<div className="p-8 text-sm text-slate-400">Loading…</div>}>{children}</Suspense>
      </body>
    </html>
  );
}
