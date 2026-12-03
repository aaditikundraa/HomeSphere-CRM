import nodemailer from "nodemailer";

type Result = { status: "sent" | "logged" | "failed"; note: string };

const BLOCKED_DOMAINS = ["example.com", "example.in", "homesphere.demo"];

export function isRealAddress(email: string) {
  return !BLOCKED_DOMAINS.includes(email.split("@")[1]?.toLowerCase() ?? "");
}

export function emailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function renderEmailHtml(name: string, subject: string, body: string) {
  const paragraphs = escapeHtml(body)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.6">${p.replace(/\n/g, "<br/>")}</p>`)
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#f4f3f9;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1f1d3a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(49,49,140,.08)">
<tr><td style="background:linear-gradient(90deg,#5C2F8C,#31318C,#54B5B0);padding:20px 28px;color:#fff;font-size:20px;font-weight:700">HomeSphere</td></tr>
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

export async function sendEmail(opts: { to: string; name: string; subject: string; body: string }): Promise<Result> {
  const domain = opts.to.split("@")[1]?.toLowerCase() ?? "";
  if (BLOCKED_DOMAINS.includes(domain)) {
    return { status: "logged", note: "Demo address — shown in the in-app outbox only" };
  }
  if (!emailConfigured()) {
    return { status: "logged", note: "Email not configured — saved to the in-app outbox" };
  }
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 465),
      secure: Number(process.env.SMTP_PORT ?? 465) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    await transporter.sendMail({
      from: process.env.SMTP_FROM || `HomeSphere <${process.env.SMTP_USER}>`,
      to: opts.to,
      subject: opts.subject,
      text: `Hi ${opts.name.split(" ")[0]},\n\n${opts.body}\n\nWarm regards,\nTeam HomeSphere`,
      html: renderEmailHtml(opts.name, opts.subject, opts.body),
    });
    return { status: "sent", note: "Delivered via SMTP" };
  } catch (e) {
    return { status: "failed", note: "SMTP error: " + (e instanceof Error ? e.message : String(e)).slice(0, 180) };
  }
}
