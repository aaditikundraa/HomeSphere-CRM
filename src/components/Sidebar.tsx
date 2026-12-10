"use client";
/* eslint-disable @next/next/no-img-element */
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Megaphone, Send, Briefcase, KanbanSquare, Headset, Bot, Truck, Users, Mail,
  CheckCircle2, Workflow, ScrollText, FlaskConical, ClipboardCheck, BarChart3,
  FileWarning, Layers, Network, Route, IdCard, GitMerge, PlayCircle } from "lucide-react";

type Item = { href: string; label: string; icon: React.ElementType; badge?: number };
type Group = { title: string; team?: string; color?: string; items: Item[] };

export function Sidebar({ team, approvals, stage }: { team: string; approvals: number; stage: "before" | "part1" | "part2" }) {
  const path = usePathname();
  const groups: Group[] = [
    {
      title: "The story",
      items: [
        { href: "/before", label: "Before · problem statement", icon: FileWarning },
        { href: "/part-1", label: "Part 1 · what we changed", icon: Layers },
        { href: "/part-b", label: "Part 2 · integrated system", icon: Network },
      ],
    },
    ...(stage === "part2"
      ? [{
          title: "Part 2 · Integrated",
          color: "#2f7f7b",
          items: [
            { href: "/part-b/journey", label: "Unified journey", icon: Route },
            { href: "/part-b/customer-360", label: "Customer 360 by role", icon: IdCard },
            { href: "/part-b/data-flow", label: "Data flow", icon: Workflow },
            { href: "/part-b/merge-review", label: "Merge review", icon: GitMerge },
            { href: "/part-b/scenarios", label: "Scenarios A & B", icon: PlayCircle },
          ],
        }]
      : []),
    { title: "", items: [{ href: "/", label: "Overview", icon: LayoutDashboard }] },
    { title: "Marketing", team: "marketing", color: "#5C2F8C", items: [{ href: "/marketing", label: "Marketing hub", icon: Megaphone }, { href: "/marketing/campaigns", label: "Campaigns", icon: Send }] },
    { title: "Sales", team: "sales", color: "#31318C", items: [{ href: "/sales", label: "Sales hub", icon: Briefcase }, { href: "/sales/pipeline", label: "Pipeline", icon: KanbanSquare }] },
    { title: "Service", team: "service", color: "#3F9A96", items: [{ href: "/service", label: "Service hub", icon: Headset }, { href: "/service/chat", label: "WhatsApp bot", icon: Bot }, { href: "/service/visits", label: "Field visits", icon: Truck }] },
    { title: "Shared", items: [{ href: "/customers", label: "Customer 360", icon: Users }, { href: "/inbox", label: "Message centre", icon: Mail }, { href: "/approvals", label: "Approvals", icon: CheckCircle2, badge: approvals }] },
    { title: "Automation", items: [{ href: "/automations", label: "Automation studio", icon: Workflow }, { href: "/automations/log", label: "Automation log", icon: ScrollText }] },
    { title: "Presentation", items: [{ href: "/demo", label: "Demo control panel", icon: FlaskConical }, { href: "/coverage", label: "Brief coverage", icon: ClipboardCheck }, { href: "/metrics", label: "Success metrics", icon: BarChart3 }] },
  ];
  const isActive = (href: string) => (href === "/" ? path === "/" : path === href || (path.startsWith(href + "/") && !groups.some((g) => g.items.some((i) => i.href !== href && i.href.startsWith(href + "/") && path.startsWith(i.href)))));
  return (
    <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-white lg:flex">
      <Link href="/" className="flex items-center gap-2.5 px-5 py-5">
        <img src="/logo.svg" alt="HomeSphere" className="h-9 w-9" />
        <div>
          <div className="text-[17px] font-bold leading-none tracking-tight">HomeSphere</div>
          <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">One HomeSphere CRM</div>
        </div>
      </Link>
      <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-6">
        {groups.map((g, i) => (
          <div key={i}>
            {g.title && (
              <div className="mb-1 flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: g.color ?? "#8a89a3" }}>
                {g.title}
                {g.team && g.team === team && <span className="rounded-full px-1.5 py-0.5 text-[9px] normal-case tracking-normal text-white" style={{ background: g.color }}>your team</span>}
              </div>
            )}
            {g.items.map((it) => {
              const active = isActive(it.href);
              const Icon = it.icon;
              return (
                <Link
                  key={it.href}
                  href={it.href}
                  className={`group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition ${active ? "bg-[#ececf8] font-semibold text-brand-indigo" : "text-[#46455f] hover:bg-canvas"}`}
                >
                  <Icon size={17} strokeWidth={active ? 2.3 : 1.8} style={{ color: active ? g.color ?? "#31318C" : undefined }} />
                  <span className="flex-1">{it.label}</span>
                  {!!it.badge && <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white">{it.badge}</span>}
                  <LinkPending />
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}

export function MobileNav() {
  const links = [
    ["/before", "Before"], ["/part-1", "Part 1"], ["/part-b", "Part 2"], ["/", "Overview"], ["/marketing", "Marketing"], ["/sales", "Sales"], ["/service", "Service"], ["/customers", "Customers"],
    ["/approvals", "Approvals"], ["/automations", "Automations"], ["/demo", "Demo"], ["/coverage", "Coverage"], ["/metrics", "Metrics"],
  ];
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-line bg-white px-3 py-2 lg:hidden">
      {links.map(([h, l]) => (
        <Link key={h} href={h} className="whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-canvas">
          {l}
        </Link>
      ))}
    </div>
  );
}

/** Small spinner on the link you just clicked while its page loads, so navigation never looks frozen. */
function LinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <span aria-label="Loading" className="h-3 w-3 animate-spin rounded-full border-2 border-brand-indigo border-t-transparent" /> : null;
}
