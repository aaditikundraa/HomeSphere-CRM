"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, X } from "lucide-react";
import { markNotificationsReadAction } from "@/app/actions";

type N = { id: number; title: string; body: string; severity: string; link: string | null; read: boolean; createdAt: string; team: string };

const TONE: Record<string, string> = {
  critical: "border-l-red-500",
  warning: "border-l-amber-500",
  success: "border-l-emerald-500",
  info: "border-l-brand-indigo",
};

export function NotificationBell() {
  const [items, setItems] = useState<N[]>([]);
  const [open, setOpen] = useState(false);
  const [toasts, setToasts] = useState<N[]>([]);
  const lastId = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const data: N[] = await res.json();
      setItems(data);
      const maxId = data.reduce((m, n) => Math.max(m, n.id), 0);
      if (lastId.current !== null) {
        const fresh = data.filter((n) => n.id > lastId.current! && !n.read).slice(0, 3);
        if (fresh.length) {
          setToasts((t) => [...fresh, ...t].slice(0, 4));
          fresh.forEach((f) => setTimeout(() => setToasts((t) => t.filter((x) => x.id !== f.id)), 7000));
        }
      }
      lastId.current = Math.max(lastId.current ?? 0, maxId);
    } catch {
      /* offline — try again next tick */
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [load]);

  const unread = items.filter((n) => !n.read).length;

  return (
    <>
      <div className="relative">
        <button className="relative rounded-lg p-2 text-ink hover:bg-canvas" onClick={() => setOpen((o) => !o)} aria-label="Notifications">
          <Bell size={20} />
          {unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-red-600 px-1 text-[10px] font-bold leading-[18px] text-white">{unread > 99 ? "99+" : unread}</span>}
        </button>
        {open && (
          <div className="absolute right-0 z-50 mt-2 w-96 overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div className="font-semibold">Notifications</div>
              <button
                className="text-xs font-semibold text-brand-indigo hover:underline"
                onClick={async () => {
                  await markNotificationsReadAction();
                  load();
                }}
              >
                Mark all read
              </button>
            </div>
            <div className="max-h-[420px] overflow-y-auto">
              {items.length === 0 && <div className="p-6 text-center text-sm text-muted">You're all caught up.</div>}
              {items.map((n) => (
                <Link key={n.id} href={n.link ?? "#"} onClick={() => setOpen(false)} className={`block border-b border-l-4 border-line px-4 py-3 hover:bg-canvas ${TONE[n.severity] ?? ""} ${n.read ? "opacity-60" : ""}`}>
                  <div className="text-sm font-semibold">{n.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-xs text-muted">{n.body}</div>
                  <div className="mt-1 text-[10px] uppercase tracking-wide text-[#a3a2b8]">{n.team} · {new Date(n.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</div>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="pointer-events-none fixed right-5 top-20 z-[60] flex w-96 flex-col gap-2">
        {toasts.map((n) => (
          <div key={n.id} className={`animate-slidein pointer-events-auto rounded-xl border border-l-4 border-line bg-white p-3.5 shadow-lg ${TONE[n.severity] ?? ""}`}>
            <div className="flex items-start gap-2">
              <div className="flex-1">
                <div className="text-sm font-semibold">{n.title}</div>
                <div className="mt-0.5 text-xs text-muted">{n.body}</div>
                {n.link && (
                  <Link href={n.link} className="mt-1.5 inline-block text-xs font-semibold text-brand-indigo hover:underline">
                    Open →
                  </Link>
                )}
              </div>
              <button onClick={() => setToasts((t) => t.filter((x) => x.id !== n.id))} className="text-muted hover:text-ink" aria-label="Dismiss">
                <X size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
