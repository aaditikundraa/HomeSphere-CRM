"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { SHELL_TAG } from "@/lib/shell";
import { timed } from "@/lib/timing";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { createSession, destroySession, getSession, requireSession, requireTeam, canAct } from "@/lib/auth";
import { clearFlagCache, getCtx, logActivity, sendMessage, setSetting } from "@/lib/core";
import * as E from "@/lib/engine";
import { runScenario } from "@/lib/scenarios";
import { resetAndSeed } from "@/lib/seed";
import { CATALOG_BY_KEY } from "@/lib/engine/catalog";
import { changeConsent, overrideScore } from "@/lib/engine/shared/audit";
import { decideReview, undoMerge } from "@/lib/engine/shared/identity";
import { setBillingPaused } from "@/lib/engine/shared/dataSources";
import { fastForwardB, nextStep, resetScenario, runAll, type ScenarioKey } from "@/lib/partb/scenarios";
import type { ContactChannel, Purpose } from "@/db/schema";
import type { Stage } from "@/lib/engine/scoring";

function back(form: FormData, fallback = "/") {
  const b = String(form.get("back") ?? fallback);
  return b.startsWith("/") ? b.split("?")[0] : fallback;
}

function withParam(path: string, key: string, val: string) {
  return `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(val.slice(0, 300))}`;
}

async function act(path: string, fn: () => Promise<string | void>): Promise<never> {
  let msg = "Done";
  let err: string | null = null;
  try {
    msg = (await timed(`action ${path}`, fn)) || "Done";
  } catch (e) {
    err = e instanceof Error ? e.message : String(e);
  }
  revalidateTag(SHELL_TAG);
  revalidatePath("/", "layout");
  redirect(err ? withParam(path, "err", err) : withParam(path, "flash", msg));
}

/* ───────── Auth ───────── */
export async function loginAction(_: unknown, form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) return { error: "Incorrect email or password." };
  await createSession({ userId: u.id, name: u.name, email: u.email, team: u.team, repId: u.repId });
  redirect(u.team === "manager" ? "/" : `/${u.team}`);
}

const RegisterSchema = z.object({
  name: z.string().trim().min(2, "Please enter your name"),
  email: z.string().trim().toLowerCase().email("Please enter a valid email"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  team: z.enum(["marketing", "sales", "service"]),
  city: z.string().optional(),
});

export async function registerAction(_: unknown, form: FormData) {
  const parsed = RegisterSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, email, password, team, city } = parsed.data;
  const [exists] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  if (exists) return { error: "An account with this email already exists — please sign in." };
  let repId: number | null = null;
  if (team === "sales") {
    const [rep] = await db
      .insert(schema.reps)
      .values({ name, role: "field", city: city || "Delhi NCR", expertise: ["camera", "smart_lock"], conversionRate: 0.25, capacity: 60, maxDealValue: 200000 })
      .returning();
    repId = rep.id;
  }
  const [u] = await db.insert(schema.users).values({ name, email, passwordHash: await bcrypt.hash(password, 10), team, repId }).returning();
  await createSession({ userId: u.id, name: u.name, email: u.email, team: u.team, repId: u.repId });
  redirect(`/${team}?flash=${encodeURIComponent(`Welcome to One HomeSphere, ${name.split(" ")[0]}!`)}`);
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}

/* ───────── Demo controls ───────── */
export async function setModeAction(form: FormData) {
  await requireSession();
  const v = String(form.get("stage") ?? form.get("mode") ?? "");
  const stage = v === "before" || v === "legacy" ? "before" : v === "part1" || v === "onesphere" ? "part1" : "part2";
  // Each tab opens on its own landing page so the class sees the story in order.
  const landing = { before: "/before", part1: "/part-1", part2: "/part-b" }[stage];
  const from = String(form.get("back") ?? "/");
  const stay = !["/", "/before", "/part-1"].includes(from) && !from.startsWith("/part-b");
  await act(stay ? back(form) : landing, async () => {
    await setSetting("mode", stage === "before" ? "legacy" : "onesphere");
    await setSetting("part_b", stage === "part2" ? "on" : "off");
    return stage === "before"
      ? "BEFORE — HomeSphere as it was: the initial problem statement."
      : stage === "part1"
        ? "PART 1 — One HomeSphere: 15 automations, each team running its own."
        : "PART 2 — Integrated: the same automations sharing identity, contact policy, ownership, health and priority.";
  });
}

export async function resetDemoAction(form: FormData) {
  await requireSession();
  await act(back(form, "/demo"), async () => {
    await resetAndSeed({ includeUsers: false });
    return "Demo data reset. Registered accounts were kept.";
  });
}

export async function compareAction() {
  await act("/metrics", async () => {
    await requireSession(); // same rule as "Reset demo data": any signed-in user may run it
    const { runComparison } = await import("@/lib/metrics");
    const r = await runComparison();
    return `Comparison finished in ${r.seconds} s — data was reset and the same workload ran in legacy, then One HomeSphere mode.`;
  });
}

/* ───────── Email settings (manager only) ───────── */
export async function saveEmailSettingsAction(form: FormData) {
  await act("/demo", async () => {
    await requireTeam("manager");
    const { clearEmailCache, encryptSecret } = await import("@/lib/email");
    const preset = String(form.get("preset") ?? "");
    const host = (preset === "gmail" ? "smtp.gmail.com" : preset === "outlook" ? "smtp.office365.com" : String(form.get("host") ?? "")).trim();
    const port = preset === "gmail" ? 465 : preset === "outlook" ? 587 : Number(form.get("port") || 465);
    const user = String(form.get("user") ?? "").trim();
    const pass = String(form.get("pass") ?? "").replace(/\s+/g, ""); // Gmail shows app passwords in groups of 4
    const from = String(form.get("from") ?? "").trim();
    const demoInbox = String(form.get("demoInbox") ?? "").trim().toLowerCase();
    const email = z.string().email();
    if (!host) throw new Error("Enter the SMTP server (or pick Gmail / Outlook).");
    if (!email.safeParse(user).success) throw new Error("The login must be a full email address.");
    if (demoInbox && !email.safeParse(demoInbox).success) throw new Error("The demo inbox must be an email address.");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Port must be a number such as 465 or 587.");
    const existing = await db.select().from(schema.settings).where(eq(schema.settings.key, "email_pass"));
    if (!pass && !existing.length) throw new Error("Enter the password (for Gmail, an app password).");
    await setSetting("email_host", host);
    await setSetting("email_port", String(port));
    await setSetting("email_user", user);
    await setSetting("email_from", from || `HomeSphere <${user}>`);
    await setSetting("email_demo_inbox", demoInbox);
    const allowlist = String(form.get("allowlist") ?? "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const bad = allowlist.find((a) => !email.safeParse(a).success);
    if (bad) throw new Error(`"${bad}" in the allowlist is not an email address.`);
    await setSetting("email_allowlist", allowlist.join(", "));
    if (pass) await setSetting("email_pass", encryptSecret(pass));
    clearEmailCache();
    return "Email settings saved. Use “Send test email” to check the login.";
  });
}

export async function testEmailAction(form: FormData) {
  await act("/demo", async () => {
    const s = await requireTeam("manager");
    const { sendTestEmail } = await import("@/lib/email");
    const to = String(form.get("to") ?? "").trim() || s.email;
    if (!z.string().email().safeParse(to).success) throw new Error("Enter a valid address for the test email.");
    const r = await sendTestEmail(to);
    if (r.status !== "sent") throw new Error(r.note);
    return r.note;
  });
}

export async function clearEmailSettingsAction() {
  await act("/demo", async () => {
    await requireTeam("manager");
    const { EMAIL_KEYS, clearEmailCache } = await import("@/lib/email");
    await db.delete(schema.settings).where(inArray(schema.settings.key, [...EMAIL_KEYS]));
    clearEmailCache();
    return "Email settings removed — messages go to the in-app outbox again.";
  });
}

export async function resetClockAction(form: FormData) {
  await requireSession();
  await act(back(form, "/demo"), async () => {
    await setSetting("clock_offset_days", "0");
    return "Clock reset to today.";
  });
}

export async function scenarioAction(form: FormData) {
  await requireSession();
  const id = String(form.get("id"));
  let link = "/demo";
  let message = "";
  let err: string | null = null;
  try {
    const r = await runScenario(id);
    message = r.message;
    link = r.link ?? "/demo";
  } catch (e) {
    err = e instanceof Error ? e.message : String(e);
  }
  revalidateTag(SHELL_TAG);
  revalidatePath("/", "layout");
  redirect(err ? withParam("/demo", "err", err) : `${link}?flash=${encodeURIComponent(message)}`);
}

export async function toggleAutomationAction(form: FormData) {
  const key = String(form.get("key"));
  const def = CATALOG_BY_KEY[key];
  await act(back(form, "/automations"), async () => {
    await requireTeam(def.team);
    const [row] = await db.select().from(schema.automations).where(eq(schema.automations.key, key));
    const enabled = !(row?.enabled ?? true);
    await db.insert(schema.automations).values({ key, enabled }).onConflictDoUpdate({ target: schema.automations.key, set: { enabled } });
    clearFlagCache();
    return `${key} ${def.name} ${enabled ? "enabled" : "paused"}.`;
  });
}

/* ───────── Marketing ───────── */
export async function newEnquiryAction(form: FormData) {
  await act(back(form, "/marketing"), async () => {
    await requireTeam("marketing");
    const ctx = await getCtx();
    const f = Object.fromEntries(form) as Record<string, string>;
    if (!f.name || !f.email || !f.phone) throw new Error("Name, email and phone are required.");
    const r = await E.createEnquiry(ctx, {
      name: f.name,
      email: f.email,
      phone: f.phone,
      city: f.city,
      segment: f.segment as "A",
      propertyType: f.propertyType || "Apartment",
      homeOwner: f.homeOwner === "on",
      businessName: f.businessName || null,
      source: f.source,
      enquiry: f.enquiry,
      productInterest: f.productInterest,
      budget: f.budget ? Number(f.budget) : null,
      partnerName: f.partnerName || null,
    });
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, r.leadId));
    return `Enquiry captured${r.isExisting ? " (recognised existing customer)" : ""} — score ${lead.score}, stage: ${lead.stage.toUpperCase()}.`;
  });
}

export async function behaviourAction(form: FormData) {
  await act(back(form), async () => {
    await requireTeam("marketing");
    const ctx = await getCtx();
    const cid = Number(form.get("customerId"));
    const page = String(form.get("page"));
    const times = Math.max(1, Math.min(10, Number(form.get("times") ?? 1)));
    const type = page.startsWith("email") ? "email_open" : page.startsWith("ad") ? "ad_click" : "page_view";
    await E.trackBehaviour(ctx, cid, type, page, times);
    return `Recorded ${times} × ${page}. Lead re-scored.`;
  });
}

export async function previewCampaignAction(input: { name: string; product: string; segments: string[]; message: string; channel: "email" | "whatsapp" }) {
  await requireTeam("marketing");
  const ctx = await getCtx();
  return E.runCampaign(ctx, input, true);
}

export async function launchCampaignAction(form: FormData) {
  await act("/marketing/campaigns", async () => {
    await requireTeam("marketing");
    const ctx = await getCtx();
    const segments = form.getAll("segments").map(String);
    if (!segments.length) throw new Error("Choose at least one segment.");
    const r = await E.runCampaign(
      ctx,
      { name: String(form.get("name")), product: String(form.get("product")), segments, message: String(form.get("message")), channel: form.get("channel") === "whatsapp" ? "whatsapp" : "email" },
      false,
    );
    return `Campaign sent: ${r.counts.send} sent · ${r.counts.personalise} personalised · ${r.counts.suppress} suppressed.`;
  });
}

export async function pullLeadAction(form: FormData) {
  await act(back(form, "/marketing"), async () => {
    const s = await requireSession();
    if (!canAct(s, "marketing") && !canAct(s, "sales")) throw new Error("Only Marketing or Sales can hand off leads.");
    const ctx = await getCtx();
    await E.handoffMql(ctx, Number(form.get("leadId")));
    return "Lead handed to Sales.";
  });
}

/* ───────── Sales ───────── */
export async function acceptLeadAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    const ctx = await getCtx();
    const id = Number(form.get("leadId"));
    await db.update(schema.leads).set({ stage: "accepted" }).where(eq(schema.leads.id, id));
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, id));
    await logActivity(ctx, { customerId: lead.customerId, team: "sales", type: "mql_accepted", title: `MQL accepted by ${s.name}`, automationKey: "M5" });
    return "Lead accepted.";
  });
}

export async function rejectLeadAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) throw new Error("Please give a reason — Marketing uses it to improve scoring.");
    await E.rejectLead(await getCtx(), Number(form.get("leadId")), reason, s.name);
    return "Lead returned to Marketing with your reason.";
  });
}

export async function stageAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    const stage = String(form.get("stage")) as Stage;
    await E.changeStage(await getCtx(), Number(form.get("dealId")), stage, s.name, String(form.get("lostReason") ?? "") || undefined);
    return `Moved to ${stage.replace("_", " ")}.`;
  });
}

export async function proposalAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    await requireTeam("sales");
    const r = await E.generateProposal(await getCtx(), Number(form.get("dealId")));
    return r.by === "ai" ? "Proposal drafted with generative AI — review before sending." : "Proposal drafted from the smart template — review before sending.";
  });
}

export async function sendQuoteAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    await E.sendQuote(await getCtx(), Number(form.get("dealId")), s.name, String(form.get("text") ?? "") || undefined);
    return "Quotation emailed to the customer (valid 14 days). Follow-up cadence started.";
  });
}

export async function discountAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    const pct = Number(form.get("pct"));
    if (!(pct > 0 && pct <= 40)) throw new Error("Discount must be between 1% and 40%.");
    await E.requestDiscount(await getCtx(), Number(form.get("dealId")), pct, s.name);
    return pct <= 10 ? `${pct}% discount auto-approved.` : `${pct}% discount sent to the sales manager for approval.`;
  });
}

export async function logCallAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    await E.logContact(await getCtx(), Number(form.get("dealId")), String(form.get("note") ?? "Call made"), s.name);
    return "Call logged — pipeline updated automatically.";
  });
}

export async function nbaAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    const accept = form.get("decision") === "accept";
    const note = String(form.get("note") ?? "");
    if (!accept && !note.trim()) throw new Error("Please give a reason for overriding — it helps improve recommendations.");
    await E.decideNba(await getCtx(), Number(form.get("dealId")), accept, note, s.name);
    return accept ? "Recommendation accepted and executed." : "Recommendation overridden — your reason was logged.";
  });
}

export async function pinAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    await requireTeam("sales");
    const id = Number(form.get("dealId"));
    const [d] = await db.select().from(schema.deals).where(eq(schema.deals.id, id));
    await db.update(schema.deals).set({ pinned: !d.pinned }).where(eq(schema.deals.id, id));
    return d.pinned ? "Unpinned from Top 5." : "Pinned to Top 5.";
  });
}

export async function addStakeholderAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    const name = String(form.get("name") ?? "").trim();
    if (!name) throw new Error("Enter the stakeholder's name.");
    const role = String(form.get("role") ?? "other") as "owner";
    const influence = String(form.get("influence") ?? "influencer") as "decision_maker";
    if (!["owner", "finance", "operations", "it", "other"].includes(role)) throw new Error("Unknown role.");
    if (!["decision_maker", "influencer", "user"].includes(influence)) throw new Error("Unknown influence.");
    await E.addStakeholder(await getCtx(), Number(form.get("dealId")), { name, role, influence }, s.name);
    return `${name} added to the stakeholder map.`;
  });
}

export async function stakeholderContactedAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    await E.markStakeholderContacted(await getCtx(), Number(form.get("stakeholderId")), s.name);
    return "Marked as contacted — win probability updated.";
  });
}

export async function siteNotesAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    await E.saveSiteNotes(await getCtx(), Number(form.get("dealId")), String(form.get("siteNotes") ?? "").slice(0, 2000), String(form.get("specialInstructions") ?? "").slice(0, 1000), s.name);
    return "Site assessment saved — it will travel to the installer in the handover pack.";
  });
}

export async function societyQuoteAction(form: FormData) {
  await act(back(form, "/sales"), async () => {
    const s = await requireTeam("sales");
    const flats = Math.round(Number(form.get("flats")));
    const perFlat = Math.round(Number(form.get("perFlat")));
    if (!(flats > 0 && flats <= 5000)) throw new Error("Flats must be between 1 and 5,000.");
    if (!(perFlat >= 1000 && perFlat <= 500000)) throw new Error("Per-flat price must be between ₹1,000 and ₹5,00,000.");
    const q = await E.societyBulkQuote(await getCtx(), Number(form.get("dealId")), flats, perFlat, s.name);
    return `Society quote: ₹${q.net.toLocaleString("en-IN")} after a ${q.discountPct}% volume discount (no approval needed).`;
  });
}

/* ───────── Service ───────── */
export async function newTicketAction(form: FormData) {
  await act(back(form, "/service"), async () => {
    await requireTeam("service");
    const f = Object.fromEntries(form) as Record<string, string>;
    if (!f.customerId) throw new Error("Choose a customer.");
    const t = await E.createTicket(await getCtx(), { customerId: Number(f.customerId), channel: f.channel, category: f.category, subject: f.subject, description: f.description || f.subject });
    return `Ticket #${t.id} created → ${t.priority} (${t.queue}).`;
  });
}

export async function resolveTicketAction(form: FormData) {
  await act(back(form, "/service"), async () => {
    const s = await requireTeam("service");
    const csat = form.get("csat") ? Number(form.get("csat")) : null;
    await E.resolveTicket(await getCtx(), Number(form.get("ticketId")), csat, String(form.get("note") ?? "Resolved"), s.name);
    return "Ticket resolved.";
  });
}

export async function startTicketAction(form: FormData) {
  await act(back(form, "/service"), async () => {
    const s = await requireTeam("service");
    const id = Number(form.get("ticketId"));
    await db.update(schema.tickets).set({ status: "in_progress" }).where(and(eq(schema.tickets.id, id), inArray(schema.tickets.status, ["open"])));
    const [t] = await db.select().from(schema.tickets).where(eq(schema.tickets.id, id));
    await logActivity(await getCtx(), { customerId: t.customerId, team: "service", type: "ticket", title: `Ticket #${id} picked up by ${s.name}` });
    return "You now own this ticket.";
  });
}

export async function overridePriorityAction(form: FormData) {
  await act(back(form, "/service"), async () => {
    const s = await requireTeam("service");
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) throw new Error("Give a reason for the override.");
    await E.overridePriority(await getCtx(), Number(form.get("ticketId")), String(form.get("priority")) as "P1", reason, s.name);
    return "Priority overridden.";
  });
}

export async function reassignAgentAction(form: FormData) {
  await act(back(form, "/service"), async () => {
    const s = await requireTeam("service");
    await E.reassignAgent(await getCtx(), Number(form.get("ticketId")), Number(form.get("agentId")), s.name);
    return "Ticket reassigned.";
  });
}

export async function deviceOfflineAction(form: FormData) {
  await act(back(form), async () => {
    await requireTeam("service");
    const t = await E.deviceOffline(await getCtx(), Number(form.get("deviceId")));
    return t ? `Proactive ticket #${t.id} created.` : "Device marked offline (legacy: nobody alerted).";
  });
}

export async function apptMissedAction(form: FormData) {
  await act(back(form), async () => {
    await requireTeam("service");
    await E.appointmentMissed(await getCtx(), Number(form.get("appointmentId")));
    return "Visit marked as missed — recovery workflow ran.";
  });
}

export async function apptDoneAction(form: FormData) {
  await act(back(form), async () => {
    const s = await requireTeam("service");
    await E.completeAppointment(await getCtx(), Number(form.get("appointmentId")), s?.name ?? "Service");
    return "Visit marked complete.";
  });
}

export async function chatAction(input: { customerId: number; sessionId: string; message: string }) {
  await requireSession();
  const msg = input.message.trim().slice(0, 500);
  if (!msg) return;
  await E.chatTurn(await getCtx(), input.customerId, input.sessionId, msg);
  revalidatePath("/service/chat");
}

export async function sendAssistReplyAction(form: FormData) {
  await act(back(form), async () => {
    const s = await requireTeam("service");
    const body = String(form.get("body") ?? "").trim().slice(0, 2000);
    if (!body) throw new Error("The reply is empty.");
    const channel = form.get("channel") === "email" ? "email" : "whatsapp";
    await E.sendAssistReply(await getCtx(), Number(form.get("ticketId")), body, channel, s.name);
    return "Reply sent to the customer.";
  });
}

export async function answerSurveyAction(form: FormData) {
  await act(back(form), async () => {
    const s = await requireTeam("service");
    const csat = Number(form.get("csat"));
    const npsRaw = String(form.get("nps") ?? "");
    const nps = npsRaw === "" ? null : Number(npsRaw);
    if (!(csat >= 1 && csat <= 5) || (nps != null && !(nps >= 0 && nps <= 10))) throw new Error("CSAT must be 1–5 and NPS 0–10.");
    const ticketId = form.get("ticketId") ? Number(form.get("ticketId")) : null;
    const route = await E.answerSurvey(await getCtx(), { customerId: Number(form.get("customerId")), ticketId, csat, nps }, `Simulated by ${s.name}`);
    return route === "detractor" ? "Detractor — callback task created and churn re-scored." : route === "promoter" ? "Promoter — referral and review asks checked." : "Passive — score stored.";
  });
}

export async function customerRepliedAction(form: FormData) {
  await act(back(form), async () => {
    await requireSession();
    await E.customerReplied(await getCtx(), Number(form.get("communicationId")));
    return "Reply recorded.";
  });
}

export async function churnSignalAction(form: FormData) {
  await act(back(form), async () => {
    await requireTeam("service");
    const ctx = await getCtx();
    const id = Number(form.get("customerId"));
    const signal = String(form.get("signal"));
    const ch = signal === "app_usage" ? await E.appUsageDropped(ctx, id) : signal === "device_removed" ? await E.deviceRemovedFromAccount(ctx, id) : null;
    if (signal !== "app_usage" && signal !== "device_removed") throw new Error("Unknown signal.");
    return ch ? `Churn re-scored: ${ch.score} (${ch.level}).` : "Legacy mode — the signal is logged but nobody scores churn.";
  });
}

export async function lowBatteryAction(form: FormData) {
  await act(back(form), async () => {
    await requireTeam("service");
    const a = await E.lowBattery(await getCtx(), Number(form.get("deviceId")));
    return a ? "Preventive battery visit booked — no fault ticket." : "Battery advice sent (or legacy: nothing happens).";
  });
}

/* ───────── Customer 360 ───────── */
export async function sendCustomerMessageAction(form: FormData) {
  await act(back(form), async () => {
    const s = await requireSession();
    const ctx = await getCtx();
    const body = String(form.get("body") ?? "").trim();
    if (!body) throw new Error("Write a message first.");
    const channel = String(form.get("channel")) as "email" | "whatsapp";
    const res = await sendMessage(ctx, { customerId: Number(form.get("customerId")), channel, subject: String(form.get("subject") ?? "") || "A message from HomeSphere", body, sentBy: `${s.name} (${s.team})` });
    return res?.status === "sent" ? "Email delivered to the customer's inbox." : res?.status === "failed" ? `Email failed: ${res.statusNote}` : `Message recorded (${res?.statusNote ?? res?.status}).`;
  });
}

export async function updateContactAction(form: FormData) {
  await act(back(form), async () => {
    await requireSession();
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    if (!z.string().email().safeParse(email).success) throw new Error("Enter a valid email address.");
    await db
      .update(schema.customers)
      .set({ name: String(form.get("name")).trim(), email, phone: String(form.get("phone")).trim() })
      .where(eq(schema.customers.id, Number(form.get("customerId"))));
    return "Contact details updated.";
  });
}

/* ───────── Part B: audited changes ───────── */
export async function changeConsentAction(form: FormData) {
  await act(back(form), async () => {
    const s = await requireSession();
    await changeConsent(await getCtx(), {
      customerId: Number(form.get("customerId")),
      channel: String(form.get("channel")) as ContactChannel,
      purpose: String(form.get("purpose")) as Purpose,
      granted: form.get("granted") === "yes",
      by: `${s.name} (${s.team})`,
      reason: String(form.get("reason") ?? ""),
      customerRequested: form.get("customerRequested") === "on",
    });
    return "Consent updated and audited.";
  });
}

export async function overrideScoreAction(form: FormData) {
  await act(back(form), async () => {
    const s = await requireSession();
    if (s.team === "service") throw new Error("Only Marketing, Sales or a manager can override a lead score.");
    await overrideScore(await getCtx(), { leadId: Number(form.get("leadId")), newScore: Number(form.get("score")), by: `${s.name} (${s.team})`, reason: String(form.get("reason") ?? "") });
    return "Score overridden — the reason is in the audit log.";
  });
}

/* ───────── Part B: identity & data flow ───────── */
export async function decideMergeReviewAction(form: FormData) {
  await act(back(form, "/part-b/merge-review"), async () => {
    const s = await requireTeam("manager");
    const approve = form.get("decision") === "approve";
    const r = await decideReview(await getCtx(), Number(form.get("id")), approve, `${s.name} (CRM admin)`);
    if (r === null) return "That review had already been decided — nothing changed.";
    return approve ? "Merged into one HS-ID — the merge log has an Undo." : "Kept as two separate people.";
  });
}

export async function undoMergeAction(form: FormData) {
  await act(back(form, "/part-b/merge-review"), async () => {
    const s = await requireTeam("manager");
    await undoMerge(await getCtx(), Number(form.get("id")), `${s.name} (CRM admin)`);
    return "Merge undone — the two profiles are separate again.";
  });
}

export async function billingFeedAction(form: FormData) {
  await act(back(form, "/part-b/data-flow"), async () => {
    await requireTeam("manager");
    const paused = form.get("paused") === "true";
    await setBillingPaused(paused);
    return paused ? "Billing feed paused — after 24 h without a batch, renewals pause and the admin is alerted." : "Billing feed resumed — it arrives with the next nightly batch.";
  });
}

/* ───────── Part B: scenarios A & B ───────── */
export async function partbScenarioAction(form: FormData) {
  const sc: ScenarioKey = form.get("s") === "B" ? "B" : "A";
  await act(`/part-b/scenarios?s=${sc}`, async () => {
    await requireTeam("manager");
    const op = String(form.get("op"));
    if (op === "reset") {
      await resetScenario(sc);
      return `Scenario ${sc} reset — its records are back to the “before” state from the deck. Press Next step.`;
    }
    if (op === "all") {
      await runAll(sc);
      return `Scenario ${sc} replayed from the start.`;
    }
    return (await nextStep(sc)) ? `Scenario ${sc}: next step done.` : `Scenario ${sc} is complete.`;
  });
}

export async function partbFastForwardAction(form: FormData) {
  await act("/part-b/scenarios?s=B", async () => {
    const s = await requireTeam("manager");
    const ff = await fastForwardB(Number(form.get("csat")), s.name);
    return `+14 days with post-fix CSAT ${ff.csat}/5 → health ${ff.health}. See the resume rules.`;
  });
}

export async function newBranchAction(form: FormData) {
  await act(back(form), async () => {
    await requireSession();
    await E.newBranch(await getCtx(), Number(form.get("customerId")), String(form.get("city") ?? "new location"));
    return "New-branch opportunity sent to Sales.";
  });
}

/* ───────── Approvals & notifications ───────── */
export async function decideApprovalAction(form: FormData) {
  await act(back(form, "/approvals"), async () => {
    const s = await requireSession();
    const id = Number(form.get("id"));
    const [a] = await db.select().from(schema.approvals).where(eq(schema.approvals.id, id));
    if (!a) throw new Error("Approval not found.");
    if (!canAct(s, a.team)) throw new Error(`Only the ${a.team} team (or a manager) can decide this.`);
    const approve = form.get("decision") === "approve";
    const note = String(form.get("note") ?? "");
    if (!approve && !note.trim()) throw new Error("Please give a reason for overriding.");
    await E.decideApproval(await getCtx(), id, approve, note, s.name);
    return approve ? "Approved — automation continued." : "Overridden — your decision was recorded.";
  });
}

export async function markNotificationsReadAction() {
  const s = await getSession();
  if (!s) return;
  const teams = s.team === "manager" ? ["all", "manager", "marketing", "sales", "service"] : ["all", s.team];
  await db.update(schema.notifications).set({ read: true }).where(inArray(schema.notifications.team, teams));
  revalidateTag(SHELL_TAG);
  revalidatePath("/", "layout");
}
