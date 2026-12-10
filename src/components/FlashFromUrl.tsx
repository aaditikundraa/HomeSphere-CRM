"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";

export function FlashFromUrl() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const flash = params.get("flash");
  const err = params.get("err");
  const [shown, setShown] = useState<{ msg: string; err: boolean; path: string } | null>(null);

  useEffect(() => {
    if (flash || err) {
      setShown({ msg: (err ?? flash)!, err: Boolean(err), path });
      // Drop only flash/err; keep the page's own query (e.g. ?s=B, ?stage=service).
      const rest = new URLSearchParams(params.toString());
      rest.delete("flash");
      rest.delete("err");
      const q = rest.toString();
      router.replace(q ? `${path}?${q}` : path, { scroll: false });
      if (!err) {
        const t = setTimeout(() => setShown(null), 9000);
        return () => clearTimeout(t);
      }
    }
  }, [flash, err, path, router, params]);

  // Leaving the page clears the message for good (it must not come back on return).
  useEffect(() => {
    setShown((cur) => (cur && cur.path !== path ? null : cur));
  }, [path]);

  // Scoped to the page that set it: the layout stays mounted across navigation, so hide it elsewhere.
  if (!shown || shown.path !== path) return null;
  return (
    <div className={`animate-slidein mb-5 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${shown.err ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
      <span>{shown.err ? "⚠️" : "✅"}</span>
      <div className="flex-1">{shown.msg}</div>
      <button onClick={() => setShown(null)} aria-label="Dismiss" className="opacity-60 hover:opacity-100">
        <X size={16} />
      </button>
    </div>
  );
}
