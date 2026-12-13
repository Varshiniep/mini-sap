import { redirect } from "next/navigation";
import { getSession } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  const s = await getSession();
  if (s) redirect(PORTALS[s.role].base);
  return (
    <div data-login-bg className="flex min-h-screen items-center justify-center bg-brand-900 bg-[url(/login-bg.jpg)] bg-cover bg-center p-6 lg:items-end lg:justify-end lg:pb-[5vh] lg:pr-[3vw]">
      <div className="w-full max-w-sm rounded-xl border border-white/60 bg-white/90 p-7 shadow-2xl backdrop-blur-sm lg:max-w-[22rem]">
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
