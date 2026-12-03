/* eslint-disable @next/next/no-img-element */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="brand-gradient relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-white p-2.5 shadow-lg">
            <img src="/logo.svg" alt="" className="h-9 w-9" />
          </div>
          <div>
            <div className="text-xl font-bold tracking-tight">HomeSphere</div>
            <div className="text-xs uppercase tracking-[0.2em] text-white/70">One HomeSphere CRM</div>
          </div>
        </div>
        <div>
          <h1 className="max-w-md text-4xl font-bold leading-tight">Automation that improves the relationship — not just the workload.</h1>
          <p className="mt-4 max-w-md text-white/80">
            One shared customer view for Marketing, Sales and Service. Fifteen automations, each with clear triggers, rules and a human in the loop.
          </p>
          <div className="mt-8 grid max-w-md grid-cols-3 gap-3 text-sm">
            {[
              ["Marketing", "Prospect → MQL"],
              ["Sales", "Lead → Customer"],
              ["Service", "Resolution → Retention"],
            ].map(([a, b]) => (
              <div key={a} className="rounded-xl bg-white/12 p-3 backdrop-blur">
                <div className="font-semibold">{a}</div>
                <div className="text-xs text-white/75">{b}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="text-xs text-white/60">CRM course prototype · HomeSphere is a fictional company from the case brief.</div>
        <svg className="pointer-events-none absolute -bottom-24 -right-24 h-96 w-96 opacity-10" viewBox="180 170 940 945">
          <g fill="none" stroke="#fff" strokeWidth="50">
            <path d="M305 470 L650 218 L995 470" />
            <path d="M392 468 L392 907 L557 907 L557 754" />
            <path d="M908 468 L908 907 L743 907 L743 621" />
          </g>
        </svg>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <img src="/logo.svg" alt="" className="h-10 w-10" />
            <div className="text-xl font-bold">HomeSphere</div>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
