import Link from "next/link";

const STEPS = [
  { key: "before", href: "/before", label: "Before", title: "The initial problem statement", color: "#d97706" },
  { key: "part1", href: "/part-1", label: "Part 1 · One HomeSphere", title: "15 automations, one per problem", color: "#31318C" },
  { key: "part2", href: "/part-b", label: "Part 2 · Integrated", title: "One system: shared identity, policy, owner, health, priority", color: "#2f7f7b" },
] as const;

/** Before → Part 1 → Part 2, shown at the top of each landing page. */
export function StoryNav({ current }: { current: "before" | "part1" | "part2" }) {
  return (
    <div className="mb-6 grid gap-3 md:grid-cols-3">
      {STEPS.map((s, i) => {
        const on = s.key === current;
        return (
          <Link key={s.key} href={s.href} className={`card block px-4 py-3 transition hover:shadow-md ${on ? "ring-2" : "opacity-80"}`} style={on ? { borderTop: `3px solid ${s.color}`, ["--tw-ring-color" as string]: s.color } : { borderTop: `3px solid ${s.color}` }}>
            <div className="text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: s.color }}>Step {i + 1} · {s.label}</div>
            <div className="mt-1 text-sm font-semibold">{s.title}</div>
          </Link>
        );
      })}
    </div>
  );
}
