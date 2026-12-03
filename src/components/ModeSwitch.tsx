"use client";

import { usePathname } from "next/navigation";

export function ModeSwitch({ mode, action }: { mode: string; action: (f: FormData) => Promise<void> }) {
  const path = usePathname();
  return (
    <form action={action} className="flex items-center rounded-xl bg-canvas p-1 text-xs font-semibold" title="Compare HomeSphere before and after the One HomeSphere project">
      <input type="hidden" name="back" value={path} />
      <button name="mode" value="legacy" className={`rounded-lg px-2.5 py-1.5 transition ${mode === "legacy" ? "bg-amber-500 text-white shadow" : "text-muted hover:text-ink"}`}>
        Before
      </button>
      <button name="mode" value="onesphere" className={`rounded-lg px-2.5 py-1.5 transition ${mode === "onesphere" ? "brand-gradient text-white shadow" : "text-muted hover:text-ink"}`}>
        One HomeSphere
      </button>
    </form>
  );
}
