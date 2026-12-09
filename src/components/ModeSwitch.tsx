"use client";

import { usePathname } from "next/navigation";

/** Header tabs: Before (the problem statement) → Part 1 (One HomeSphere) → Part 2 (integrated system). */
export function ModeSwitch({ stage, action }: { stage: "before" | "part1" | "part2"; action: (f: FormData) => Promise<void> }) {
  const path = usePathname();
  const tab = (value: string, active: boolean, activeClass: string, label: string, title: string) => (
    <button name="stage" value={value} title={title} aria-pressed={active} className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 transition ${active ? `${activeClass} text-white shadow` : "text-muted hover:text-ink"}`}>
      {label}
    </button>
  );
  return (
    <form action={action} className="flex items-center rounded-xl bg-canvas p-1 text-xs font-semibold">
      <input type="hidden" name="back" value={path} />
      {tab("before", stage === "before", "bg-amber-500", "Before", "The initial problem statement — HomeSphere before the project")}
      {tab("part1", stage === "part1", "brand-gradient", "Part 1 · One HomeSphere", "Part 1 — 15 automations (M1–M5, S1–S5, V1–V5)")}
      {tab("part2", stage === "part2", "bg-brand-teal-dark", "Part 2 · Integrated", "Part 2 — the same automations running as one integrated system")}
    </form>
  );
}
