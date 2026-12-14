import { redirect } from "next/navigation";
import { getSession } from "@/lib/dal";
import { PORTALS } from "@/lib/portals";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  const s = await getSession();
  if (s) redirect(PORTALS[s.role].base);
  return (
    <div data-login-bg className="relative flex min-h-screen flex-col items-center justify-start overflow-hidden bg-brand-900 bg-[url(/login-bg-2.jpg)] bg-cover bg-center px-4 py-6 sm:py-8">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/login-brand.jpg" alt="Hyundai Motor India Limited · SAP · Progress for Humanity · New Thinking. New Possibilities."
        className="w-full max-w-[640px] select-none [mask-composite:intersect] [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent),linear-gradient(to_bottom,transparent,black_14%,black_86%,transparent)]" draggable={false} />
      <div className="mt-6 w-full max-w-[420px] rounded-2xl border border-white/70 bg-white/75 px-9 pb-8 pt-8 shadow-[0_20px_60px_-15px_rgba(15,23,42,0.45)] backdrop-blur-xl sm:mt-10">
        <div className="mb-5 border-b border-slate-300/70 pb-4 text-center">
          <h1 className="text-2xl font-bold text-brand-900">HMIL Mini-SAP</h1>
          <p className="mt-0.5 text-sm text-slate-700">Material Control Monitoring &amp; Automation</p>
        </div>
        <LoginForm />
      </div>
    </div>
  );
}
