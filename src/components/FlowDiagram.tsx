import type { AutomationDef } from "@/lib/engine/catalog";
import { TEAM_META } from "@/lib/engine/catalog";

/** Trigger → Conditions → Actions → Human step — the exact automation flow, slide-ready. */
export function FlowDiagram({ a }: { a: AutomationDef }) {
  const color = TEAM_META[a.team].color;
  const cols: { title: string; icon: string; items: string[]; bg: string; border: string }[] = [
    { title: "Trigger", icon: "⚡", items: a.trigger, bg: "#ffffff", border: color },
    { title: "Conditions / decision rules", icon: "◆", items: a.conditions, bg: "#fffbeb", border: "#d97706" },
    { title: "Automated actions", icon: "⚙", items: a.actions, bg: "#f0fdf4", border: "#059669" },
    { title: "Human intervention", icon: "👤", items: a.human, bg: "#f5f3ff", border: "#5C2F8C" },
  ];
  return (
    <div className="grid gap-3 lg:grid-cols-[1fr_auto_1.3fr_auto_1.2fr_auto_1fr]">
      {cols.map((c, i) => (
        <div key={c.title} className="contents">
          <div className="rounded-xl border-2 p-3.5" style={{ background: c.bg, borderColor: c.border }}>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide" style={{ color: c.border }}>
              <span>{c.icon}</span> {c.title}
            </div>
            <ul className="space-y-1.5 text-[13px] leading-snug">
              {c.items.map((x, j) => (
                <li key={j} className="flex gap-1.5">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full" style={{ background: c.border }} />
                  {x}
                </li>
              ))}
            </ul>
          </div>
          {i < cols.length - 1 && <div className="hidden items-center justify-center text-2xl text-[#b5b4c9] lg:flex">→</div>}
        </div>
      ))}
    </div>
  );
}
