import nodemailer, { type Transporter } from "nodemailer";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";

type Result = { status: "sent" | "logged" | "failed"; note: string };

const BLOCKED_DOMAINS = ["example.com", "example.in", "homesphere.demo"];

export function isRealAddress(email: string) {
  return !BLOCKED_DOMAINS.includes(email.split("@")[1]?.toLowerCase() ?? "");
}

/* ───────── Configuration: saved in the app (Settings → Email) or from environment variables ───────── */

export const EMAIL_KEYS = ["email_host", "email_port", "email_user", "email_pass", "email_from", "email_demo_inbox", "email_allowlist"] as const;

export type EmailConfig = { host: string; port: number; user: string; pass: string; from: string; demoInbox: string | null; allowlist: string[]; source: "app" | "env" };

function key() {
  return createHash("sha256").update(process.env.AUTH_SECRET || "homesphere-demo-fallback-secret-please-set-AUTH_SECRET").digest();
}

/** AES-256-GCM with a key derived from AUTH_SECRET, so the SMTP password is never stored in plain text. */
export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decryptSecret(stored: string) {
  try {
    const [v, iv, tag, ct] = stored.split(":");
    if (v !== "v1") return "";
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
  } catch {
    return ""; // AUTH_SECRET changed — the password must be entered again
  }
}

let cache: { at: number; cfg: EmailConfig | null; demoInbox: string | null } | null = null;

export function clearEmailCache() {
  cache = null;
}

async function load() {
  if (cache && Date.now() - cache.at < 15_000) return cache;
  const rows = await db.select().from(schema.settings).where(inArray(schema.settings.key, [...EMAIL_KEYS]));
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value])) as Partial<Record<(typeof EMAIL_KEYS)[number], string>>;
  const demoInbox = m.email_demo_inbox?.trim() || null;
  const allowlist = parseAllowlist(m.email_allowlist);
  let cfg: EmailConfig | null = null;
  const pass = m.email_pass ? decryptSecret(m.email_pass) : "";
  if (m.email_host && m.email_user && pass) {
    cfg = { host: m.email_host, port: Number(m.email_port || 465), user: m.email_user, pass, from: m.email_from || `HomeSphere <${m.email_user}>`, demoInbox, allowlist, source: "app" };
  } else if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    cfg = { host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 465), user: process.env.SMTP_USER, pass: process.env.SMTP_PASS, from: process.env.SMTP_FROM || `HomeSphere <${process.env.SMTP_USER}>`, demoInbox, allowlist, source: "env" };
  }
  cache = { at: Date.now(), cfg, demoInbox };
  return cache;
}

export function parseAllowlist(raw: string | null | undefined) {
  return [...new Set((raw ?? "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.includes("@")))];
}

/** Safety rule: a real customer address is only emailed when it is on the allowlist (or is the sender / demo inbox). */
export function onAllowlist(cfg: Pick<EmailConfig, "allowlist" | "user" | "demoInbox">, to: string) {
  const t = to.trim().toLowerCase();
  return t === cfg.user.toLowerCase() || t === (cfg.demoInbox ?? "").toLowerCase() || cfg.allowlist.includes(t);
}

export async function getEmailConfig() {
  return (await load()).cfg;
}

export async function emailConfigured() {
  return (await getEmailConfig()) != null;
}

/** What the settings page shows — never the password. */
export async function emailStatus() {
  const { cfg, demoInbox } = await load();
  const rows = await db.select().from(schema.settings).where(inArray(schema.settings.key, [...EMAIL_KEYS]));
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    configured: !!cfg,
    source: cfg?.source ?? null,
    host: (m.email_host as string) ?? cfg?.host ?? "",
    port: Number(m.email_port ?? cfg?.port ?? 465),
    user: (m.email_user as string) ?? cfg?.user ?? "",
    from: (m.email_from as string) ?? "",
    hasPassword: !!m.email_pass,
    passwordUnreadable: !!m.email_pass && !decryptSecret(m.email_pass as string),
    demoInbox,
    allowlist: cfg?.allowlist ?? parseAllowlist(m.email_allowlist as string | undefined),
  };
}

/* ───────── Sending ───────── */

const transports = new Map<string, Transporter>();
function transporter(cfg: EmailConfig) {
  const k = `${cfg.host}|${cfg.port}|${cfg.user}|${cfg.pass.length}`;
  let t = transports.get(k);
  if (!t) {
    t = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.port === 465,
      auth: { user: cfg.user, pass: cfg.pass },
      pool: true, // reuse one connection for several messages
      maxConnections: 2,
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 12_000,
    });
    transports.clear();
    transports.set(k, t);
  }
  return t;
}

/** Demo-inbox redirects are capped so a fast-forward cannot flood the inbox (or hit Gmail's limits). */
const REDIRECT_LIMIT = 15;
const REDIRECT_WINDOW = 10 * 60_000;
let redirects: number[] = [];
function takeRedirect() {
  const now = Date.now();
  redirects = redirects.filter((t) => now - t < REDIRECT_WINDOW);
  if (redirects.length >= REDIRECT_LIMIT) return false;
  redirects.push(now);
  return true;
}

/** True when an email to this address would really go out (directly or via the demo inbox). */
export async function canDeliver(email: string) {
  const cfg = await getEmailConfig();
  if (!cfg) return false;
  return isRealAddress(email) ? onAllowlist(cfg, email) : !!cfg.demoInbox;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function renderEmailHtml(name: string, subject: string, body: string, banner?: string) {
  const paragraphs = escapeHtml(body)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.6">${p.replace(/\n/g, "<br/>")}</p>`)
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#f4f3f9;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1f1d3a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(49,49,140,.08)">
<tr><td style="background:linear-gradient(90deg,#5C2F8C,#31318C,#54B5B0);padding:20px 28px;color:#fff;font-size:20px;font-weight:700">HomeSphere</td></tr>
${banner ? `<tr><td style="background:#fff7e6;padding:10px 28px;font-size:12px;color:#8a5a00">${escapeHtml(banner)}</td></tr>` : ""}
<tr><td style="padding:28px">
<p style="margin:0 0 14px">Hi ${escapeHtml(name.split(" ")[0])},</p>
${paragraphs}
<p style="margin:22px 0 0;color:#5b5a78">Warm regards,<br/>Team HomeSphere</p>
</td></tr>
<tr><td style="background:#f8f7fc;padding:14px 28px;font-size:12px;color:#8a89a3">
HomeSphere Smart Homes · Delhi NCR · Mumbai · Bengaluru · Pune · Hyderabad · Chennai<br/>
This is a demo message from the One HomeSphere CRM class prototype. Reply STOP to opt out of marketing messages.
</td></tr></table></td></tr></table></body></html>`;
}

export async function sendEmail(opts: { to: string; name: string; subject: string; body: string; allowDemoCopy?: boolean }): Promise<Result> {
  const cfg = await getEmailConfig();
  if (!cfg) return { status: "logged", note: "Email not configured — saved to the in-app outbox (add SMTP details in Email settings)" };
  let to = opts.to;
  let subject = opts.subject;
  let banner: string | undefined;
  if (isRealAddress(opts.to) && !onAllowlist(cfg, opts.to)) {
    return { status: "logged", note: "Not on the email allowlist — saved to the in-app outbox (add the address under Email settings → Allowlist)" };
  }
  if (!isRealAddress(opts.to)) {
    if (!cfg.demoInbox) return { status: "logged", note: "Demo address — shown in the in-app outbox only (set a demo inbox in Email settings to receive these)" };
    if (opts.allowDemoCopy === false) return { status: "logged", note: "Demo address — first 3 emails of this run were copied to the demo inbox; the rest are in the in-app outbox" };
    if (!takeRedirect()) return { status: "logged", note: `Demo inbox limit reached (${REDIRECT_LIMIT} per 10 min) — saved to the in-app outbox` };
    to = cfg.demoInbox;
    subject = `[Demo → ${opts.name}] ${opts.subject}`;
    banner = `Demo copy: this message was addressed to ${opts.name} <${opts.to}> and redirected to the demo inbox.`;
  }
  try {
    await transporter(cfg).sendMail({
      from: cfg.from,
      to,
      subject,
      text: `${banner ? banner + "\n\n" : ""}Hi ${opts.name.split(" ")[0]},\n\n${opts.body}\n\nWarm regards,\nTeam HomeSphere`,
      html: renderEmailHtml(opts.name, subject, opts.body, banner),
    });
    return { status: "sent", note: to === opts.to ? "Delivered via SMTP" : `Delivered to the demo inbox ${to}` };
  } catch (e) {
    return { status: "failed", note: "SMTP error: " + (e instanceof Error ? e.message : String(e)).slice(0, 180) };
  }
}

/** Settings page: check the login and send one test message. */
export async function sendTestEmail(to: string): Promise<Result> {
  const cfg = await getEmailConfig();
  if (!cfg) return { status: "failed", note: "Email is not configured yet." };
  try {
    await transporter(cfg).sendMail({
      from: cfg.from,
      to,
      subject: "HomeSphere CRM — test email",
      text: "This is a test email from the One HomeSphere CRM. If you can read this, email delivery works.",
      html: renderEmailHtml("there", "HomeSphere CRM — test email", "This is a test email from the One HomeSphere CRM.\n\nIf you can read this, email delivery works."),
    });
    return { status: "sent", note: `Test email sent to ${to}` };
  } catch (e) {
    return { status: "failed", note: "SMTP error: " + (e instanceof Error ? e.message : String(e)).slice(0, 220) };
  }
}
