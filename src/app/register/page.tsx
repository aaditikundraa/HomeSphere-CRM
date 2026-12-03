"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { registerAction } from "../actions";
import { AuthShell } from "@/components/AuthShell";

const TEAMS = [
  { id: "marketing", label: "Marketing", desc: "Prospect → Lead → MQL", color: "#5C2F8C" },
  { id: "sales", label: "Sales", desc: "Qualified lead → Customer", color: "#31318C" },
  { id: "service", label: "Service", desc: "Service → Retention", color: "#3F9A96" },
];
const CITIES = ["Delhi NCR", "Mumbai", "Bengaluru", "Pune", "Hyderabad", "Chennai"];

export default function RegisterPage() {
  const [state, action, pending] = useActionState(registerAction, null);
  const [team, setTeam] = useState("marketing");
  return (
    <AuthShell>
      <h2 className="text-2xl font-bold">Create your account</h2>
      <p className="mt-1 text-sm text-muted">Pick your sub-group — you'll land in that team's workspace.</p>
      <form action={action} className="mt-6 space-y-4">
        <div>
          <label className="label" htmlFor="name">Full name</label>
          <input className="input" id="name" name="name" required />
        </div>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" required />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input className="input" id="password" name="password" type="password" minLength={6} required />
        </div>
        <div>
          <span className="label">Team</span>
          <input type="hidden" name="team" value={team} />
          <div className="grid grid-cols-3 gap-2">
            {TEAMS.map((t) => (
              <button
                type="button"
                key={t.id}
                onClick={() => setTeam(t.id)}
                className="rounded-xl border-2 bg-white p-3 text-left transition"
                style={{ borderColor: team === t.id ? t.color : "#e7e6f0", background: team === t.id ? `${t.color}0d` : "white" }}
              >
                <div className="text-sm font-semibold" style={{ color: t.color }}>{t.label}</div>
                <div className="mt-0.5 text-[11px] leading-tight text-muted">{t.desc}</div>
              </button>
            ))}
          </div>
        </div>
        {team === "sales" && (
          <div>
            <label className="label" htmlFor="city">Your sales city</label>
            <select className="input" id="city" name="city" defaultValue="Delhi NCR">
              {CITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        )}
        {state?.error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</div>}
        <button className="btn-primary w-full py-2.5" disabled={pending}>
          {pending ? "Creating account…" : "Create account"}
        </button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already registered?{" "}
        <Link href="/login" className="font-semibold text-brand-indigo hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
