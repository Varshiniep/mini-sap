import { redirect } from "next/navigation";
import { getSession } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  const s = await getSession();
  if (s) redirect(PORTALS[s.role].base);
  return (
    <div className="flex min-h-screen items-center justify-center bg-brand-900 p-6">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-xl">
        <div className="mb-6 text-center">
          <div className="text-lg font-bold tracking-wide text-brand-900">HMIL MINI-SAP</div>
          <div className="text-sm text-slate-500">Material Control Monitoring &amp; Automation</div>
        </div>
        <LoginForm />
        <div className="mt-6 rounded-md bg-slate-50 p-3 text-xs text-slate-500">
          <div className="font-medium text-slate-600">Demo accounts (mock data)</div>
          Vendor V001 · MRP001 · CHIEF01 · ADMIN01 · PLAN01
          <br />Password: the one set by <code>npm run db:demo-passwords</code>
        </div>
      </div>
    </div>
  );
}
