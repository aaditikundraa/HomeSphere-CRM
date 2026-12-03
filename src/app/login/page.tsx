"use client";

import Link from "next/link";
import { useActionState } from "react";
import { loginAction } from "../actions";
import { AuthShell } from "@/components/AuthShell";

const DEMO = [
  { label: "Professor / Manager", email: "professor@homesphere.demo", tone: "#35619A" },
  { label: "Marketing (Ashna)", email: "ashna@homesphere.demo", tone: "#5C2F8C" },
  { label: "Sales (Isha)", email: "isha@homesphere.demo", tone: "#31318C" },
  { label: "Service (Aditi)", email: "aditi@homesphere.demo", tone: "#3F9A96" },
];

export default function LoginPage() {
  const [state, action, pending] = useActionState(loginAction, null);
  return (
    <AuthShell>
      <h2 className="text-2xl font-bold">Sign in</h2>
      <p className="mt-1 text-sm text-muted">Use your team account, or one of the demo accounts below.</p>
      <form action={action} className="mt-6 space-y-4" id="login-form">
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input className="input" id="password" name="password" type="password" required autoComplete="current-password" />
        </div>
        {state?.error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</div>}
        <button className="btn-primary w-full py-2.5" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
      </form>

      <div className="mt-8">
        <div className="label">Demo accounts · password HomeSphere@2026</div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {DEMO.map((d) => (
            <button
              key={d.email}
              type="button"
              className="rounded-xl border border-line bg-white px-3 py-2.5 text-left text-sm transition hover:border-brand-indigo"
              onClick={() => {
                const f = document.getElementById("login-form") as HTMLFormElement;
                (f.elements.namedItem("email") as HTMLInputElement).value = d.email;
                (f.elements.namedItem("password") as HTMLInputElement).value = "HomeSphere@2026";
                f.requestSubmit();
              }}
            >
              <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: d.tone }} />
              <span className="font-medium">{d.label}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="mt-8 text-center text-sm text-muted">
        New team member?{" "}
        <Link href="/register" className="font-semibold text-brand-indigo hover:underline">
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}
