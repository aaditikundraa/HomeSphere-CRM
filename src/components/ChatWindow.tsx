"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { chatAction } from "@/app/actions";
import { Send } from "lucide-react";

type Msg = { id: number; role: string; body: string; createdAt: string };

const SUGGESTIONS = [
  "I forgot my app password",
  "When is my installation?",
  "Why was I charged for HomeSphere Care?",
  "My camera is offline",
  "Where can I see old recordings?",
  "I want to add another device",
  "My main door lock is not working!",
  "This is the worst service, third time!",
];

export function ChatWindow({ customerId, sessionId, messages, customerName }: { customerId: number; sessionId: string; messages: Msg[]; customerName: string }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useState<string | null>(null);
  const router = useRouter();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, optimistic]);

  const send = (msg: string) => {
    if (!msg.trim()) return;
    setOptimistic(msg);
    setText("");
    start(async () => {
      await chatAction({ customerId, sessionId, message: msg });
      setOptimistic(null);
      router.refresh();
    });
  };

  return (
    <div className="mx-auto flex h-[620px] w-full max-w-[420px] flex-col overflow-hidden rounded-[28px] border-8 border-[#1f1d3a] bg-[#efeae2] shadow-2xl">
      <div className="flex items-center gap-3 bg-[#075e54] px-4 py-3 text-white">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white p-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="" className="h-7 w-7" />
        </div>
        <div className="flex-1">
          <div className="text-sm font-semibold">HomeSphere Support</div>
          <div className="text-[11px] text-white/75">{pending ? "typing…" : "Verified business · replies instantly"}</div>
        </div>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
        <div className="mx-auto w-fit rounded-md bg-[#fff5c4] px-2 py-1 text-center text-[11px] text-[#54656f]">Chatting as {customerName}</div>
        {messages.map((m) =>
          m.role === "system" ? (
            <div key={m.id} className="mx-auto w-fit rounded-md bg-[#e1f2fb] px-2 py-1 text-center text-[11px] text-[#35619A]">🔁 {m.body}</div>
          ) : (
            <div key={m.id} className={`flex ${m.role === "customer" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[82%] whitespace-pre-line rounded-lg px-3 py-2 text-[13px] shadow-sm ${m.role === "customer" ? "bg-[#d9fdd3]" : m.role === "agent" ? "border-l-4 border-brand-violet bg-white" : "bg-white"}`}>
                {m.role === "agent" && <div className="mb-0.5 text-[10px] font-bold text-brand-violet">Agent</div>}
                {m.body}
              </div>
            </div>
          ),
        )}
        {optimistic && (
          <div className="flex justify-end">
            <div className="max-w-[82%] rounded-lg bg-[#d9fdd3] px-3 py-2 text-[13px] opacity-70 shadow-sm">{optimistic}</div>
          </div>
        )}
        <div ref={end} />
      </div>
      <div className="flex gap-1.5 overflow-x-auto bg-[#f0f2f5] px-2 pt-2">
        {SUGGESTIONS.map((s) => (
          <button key={s} onClick={() => send(s)} disabled={pending} className="shrink-0 rounded-full border border-[#d1d7db] bg-white px-2.5 py-1 text-[11px] text-[#3b4a54] hover:bg-[#e9edef]">
            {s}
          </button>
        ))}
      </div>
      <form
        className="flex items-center gap-2 bg-[#f0f2f5] p-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} className="flex-1 rounded-full border-0 bg-white px-4 py-2 text-sm outline-none" placeholder="Type a message" />
        <button disabled={pending || !text.trim()} className="flex h-9 w-9 items-center justify-center rounded-full bg-[#00a884] text-white disabled:opacity-50" aria-label="Send">
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
