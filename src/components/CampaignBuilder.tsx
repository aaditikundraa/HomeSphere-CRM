"use client";

import { useState, useTransition } from "react";
import { launchCampaignAction, previewCampaignAction } from "@/app/actions";

const PRODUCTS: [string, string][] = [
  ["camera", "Smart security cameras"],
  ["doorbell", "Video doorbell"],
  ["smart_lock", "Smart lock"],
  ["hub", "Home automation hub"],
  ["lighting", "Smart lighting"],
  ["energy", "Energy monitoring"],
];

type Preview = Awaited<ReturnType<typeof previewCampaignAction>>;

export function CampaignBuilder({ disabled, mode }: { disabled: boolean; mode: string }) {
  const [name, setName] = useState("Festive Security Sale");
  const [product, setProduct] = useState("camera");
  const [segments, setSegments] = useState<string[]>(["A", "B", "C"]);
  const [message, setMessage] = useState("our Festive Security Sale is on — up to 20% off HomeSphere cameras and doorbells this week only.");
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pending, start] = useTransition();
  const [filter, setFilter] = useState<"all" | "send" | "personalise" | "suppress">("all");

  const toggle = (s: string) => setSegments((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]));
  const doPreview = () => start(async () => setPreview(await previewCampaignAction({ name, product, segments, message, channel })));

  return (
    <div className="grid gap-6 px-5 py-5 lg:grid-cols-[380px_1fr]">
      <form action={launchCampaignAction} className="space-y-4">
        <div>
          <label className="label">Campaign name</label>
          <input className="input" name="name" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className="label">Product promoted</label>
          <select className="input" name="product" value={product} onChange={(e) => setProduct(e.target.value)}>
            {PRODUCTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div>
          <span className="label">Segments</span>
          <div className="flex gap-2">
            {["A", "B", "C", "D"].map((s) => (
              <label key={s} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-sm font-semibold ${segments.includes(s) ? "border-brand-violet bg-[#f1ebf9] text-brand-violet" : "border-line text-muted"}`}>
                <input type="checkbox" name="segments" value={s} checked={segments.includes(s)} onChange={() => toggle(s)} className="hidden" />
                {s}
              </label>
            ))}
          </div>
        </div>
        <div>
          <label className="label">Channel</label>
          <select className="input" name="channel" value={channel} onChange={(e) => setChannel(e.target.value as "email")}>
            <option value="email">Email</option>
            <option value="whatsapp">WhatsApp (simulated)</option>
          </select>
        </div>
        <div>
          <label className="label">Message (after “Hi &lt;name&gt;, ”)</label>
          <textarea className="input min-h-24" name="message" value={message} onChange={(e) => setMessage(e.target.value)} required />
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" onClick={doPreview} disabled={pending || !segments.length}>
            {pending ? "Checking audience…" : "1 · Preview audience"}
          </button>
          <button className="btn-primary" disabled={disabled || !preview}>2 · Launch</button>
        </div>
        <p className="text-xs text-muted">
          {mode === "legacy" ? "Legacy mode: everyone in the segments receives the same message." : "Human checkpoint: the marketer reviews the send / personalise / suppress split before launching."}
        </p>
      </form>

      <div>
        {!preview ? (
          <div className="flex h-full min-h-64 items-center justify-center rounded-xl border border-dashed border-line text-sm text-muted">
            Preview the audience to see who will receive, who gets a personalised alternative, and who is protected from the message.
          </div>
        ) : (
          <div>
            <div className="grid grid-cols-4 gap-3">
              {[
                ["all", "Audience", preview.counts.total, "#1f1d3a"],
                ["send", "Send", preview.counts.send, "#31318C"],
                ["personalise", "Personalised", preview.counts.personalise, "#5C2F8C"],
                ["suppress", "Suppressed", preview.counts.suppress, "#b45309"],
              ].map(([k, l, v, c]) => (
                <button key={k as string} onClick={() => setFilter(k as "all")} className={`rounded-xl border p-3 text-left ${filter === k ? "border-brand-indigo bg-[#f5f5fc]" : "border-line"}`}>
                  <div className="text-xs font-semibold uppercase text-muted">{l}</div>
                  <div className="text-2xl font-bold" style={{ color: c as string }}>{v}</div>
                </button>
              ))}
            </div>
            <div className="mt-4 max-h-[380px] overflow-y-auto rounded-xl border border-line">
              <table className="table">
                <thead>
                  <tr><th>Customer</th><th>Decision</th><th>Why</th></tr>
                </thead>
                <tbody>
                  {(preview.sample ?? [])
                    .filter((r) => filter === "all" || r.decision === filter)
                    .sort((a, b) => (a.decision === "suppress" ? -1 : b.decision === "suppress" ? 1 : a.decision === "personalise" ? -1 : 1))
                    .map((r) => (
                      <tr key={r.id}>
                        <td className="font-medium">{r.name}</td>
                        <td>
                          <span className={`chip ${r.decision === "suppress" ? "bg-amber-50 text-amber-800" : r.decision === "personalise" ? "bg-[#f1ebf9] text-brand-violet" : "bg-[#ececf8] text-brand-indigo"}`}>{r.decision}</span>
                        </td>
                        <td className="text-xs text-muted">{r.reason}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
