import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export type Team = "marketing" | "sales" | "service" | "manager";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  team: text("team").$type<Team>().notNull(),
  repId: integer("rep_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const reps = pgTable("reps", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role").$type<"inside" | "field" | "enterprise" | "consultant">().notNull(),
  city: text("city").notNull(),
  expertise: jsonb("expertise").$type<string[]>().notNull().default([]),
  conversionRate: doublePrecision("conversion_rate").notNull().default(0.2),
  capacity: integer("capacity").notNull().default(60),
  maxDealValue: integer("max_deal_value").notNull().default(100000),
  industries: jsonb("industries").$type<string[]>().notNull().default([]),
  /** "core" reps take Part A leads; "partb" reps are the two Delhi NCR field reps of Part B Scenario A. */
  pool: text("pool").notNull().default("core"),
  /** Open deals reported by the sales system's pipeline snapshot (Part B reps). */
  openDealsSnapshot: integer("open_deals_snapshot"),
});

export type Entitlement = "none" | "care" | "amc";

/** Named service agents (V1 assignment, V4 escalation matrix). */
export const serviceAgents = pgTable("service_agents", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  skills: jsonb("skills").$type<string[]>().notNull().default([]),
  city: text("city").notNull(),
  capacity: integer("capacity").notNull().default(8),
  level: text("level").$type<"agent" | "lead" | "manager">().notNull().default("agent"),
});

export const customers = pgTable("customers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone").notNull(),
  city: text("city").notNull(),
  segment: text("segment").$type<"A" | "B" | "C" | "D">().notNull(),
  propertyType: text("property_type").notNull(),
  homeOwner: boolean("home_owner").notNull().default(true),
  businessName: text("business_name"),
  locations: integer("locations").notNull().default(1),
  status: text("status").$type<"prospect" | "customer">().notNull().default("prospect"),
  lifetimeValue: integer("lifetime_value").notNull().default(0),
  products: jsonb("products").$type<string[]>().notNull().default([]),
  referralsCount: integer("referrals_count").notNull().default(0),
  referredById: integer("referred_by_id"),
  careStatus: text("care_status").$type<"none" | "active" | "expired">().notNull().default("none"),
  careRenewalDate: timestamp("care_renewal_date"),
  warrantyEndDate: timestamp("warranty_end_date"),
  lastCsat: integer("last_csat"),
  appUsageChange: integer("app_usage_change").notNull().default(0),
  deviceUsageChange: integer("device_usage_change").notNull().default(0),
  offerNonResponses: integer("offer_non_responses").notNull().default(0),
  churnScore: integer("churn_score").notNull().default(0),
  churnReasons: jsonb("churn_reasons").$type<string[]>().notNull().default([]),
  serviceHold: boolean("service_hold").notNull().default(false),
  serviceHoldReason: text("service_hold_reason"),
  consentMarketing: boolean("consent_marketing").notNull().default(true),
  accountOwnerId: integer("account_owner_id"),
  entitlement: text("entitlement").$type<Entitlement>().notNull().default("none"),
  entitlementEndsAt: timestamp("entitlement_ends_at"),
  appActivatedAt: timestamp("app_activated_at"),
  onboardingStartedAt: timestamp("onboarding_started_at"),
  lastPreventiveVisitAt: timestamp("last_preventive_visit_at"),
  lastNps: integer("last_nps"),
  lastReviewAskAt: timestamp("last_review_ask_at"),
  flats: integer("flats"),
  /* ── Part B: identity, ownership, health ── */
  hsId: text("hs_id"),
  mergedIntoId: integer("merged_into_id"),
  ownerTeam: text("owner_team").$type<"marketing" | "sales" | "service">(),
  ownerUser: text("owner_user"),
  health: integer("health"),
  healthReasons: jsonb("health_reasons").$type<string[]>(),
  healthStale: boolean("health_stale").notNull().default(false),
  healthUpdatedAt: timestamp("health_updated_at"),
  valueTier: text("value_tier"),
  fieldSources: jsonb("field_sources").$type<Record<string, { source: string; updatedAt: string }>>(),
  partbKey: text("partb_key"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const leads = pgTable("leads", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  source: text("source").notNull(),
  productInterest: text("product_interest").notNull(),
  enquiry: text("enquiry").notNull().default(""),
  budget: integer("budget"),
  fitScore: integer("fit_score").notNull().default(0),
  intentScore: integer("intent_score").notNull().default(0),
  score: integer("score").notNull().default(0),
  stage: text("stage")
    .$type<"new" | "nurture" | "mql" | "accepted" | "rejected" | "converted" | "merged">()
    .notNull()
    .default("new"),
  nurtureTrack: text("nurture_track"),
  partnerName: text("partner_name"),
  rejectReason: text("reject_reason"),
  assignedRepId: integer("assigned_rep_id"),
  handoffPriority: text("handoff_priority"),
  handoffSummary: text("handoff_summary"),
  isExistingCustomer: boolean("is_existing_customer").notNull().default(false),
  ref: text("ref"),
  mergedIntoLeadId: integer("merged_into_lead_id"),
  mode: text("mode"),
  createdAt: timestamp("created_at").notNull(),
  lastActivityAt: timestamp("last_activity_at").notNull(),
});

export const webEvents = pgTable("web_events", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  type: text("type").notNull(),
  detail: text("detail").notNull(),
  createdAt: timestamp("created_at").notNull(),
});

export const deals = pgTable("deals", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  leadId: integer("lead_id"),
  repId: integer("rep_id"),
  title: text("title").notNull(),
  value: integer("value").notNull(),
  stage: text("stage")
    .$type<"contact" | "needs" | "recommendation" | "site_visit" | "proposal" | "negotiation" | "won" | "lost">()
    .notNull()
    .default("contact"),
  probability: integer("probability").notNull().default(10),
  expectedClose: timestamp("expected_close"),
  stageEnteredAt: timestamp("stage_entered_at").notNull(),
  lastContactAt: timestamp("last_contact_at"),
  quoteSentAt: timestamp("quote_sent_at"),
  quoteExpiresAt: timestamp("quote_expires_at"),
  discountPct: integer("discount_pct").notNull().default(0),
  discountStatus: text("discount_status"),
  lostReason: text("lost_reason"),
  decisionMakers: jsonb("decision_makers").$type<string[]>().notNull().default([]),
  consultantId: integer("consultant_id"),
  siteVisitAt: timestamp("site_visit_at"),
  recommendedBundle: text("recommended_bundle"),
  proposalDraft: text("proposal_draft"),
  nextBestAction: text("next_best_action"),
  nbaReason: text("nba_reason"),
  nbaStatus: text("nba_status"),
  stalled: boolean("stalled").notNull().default(false),
  pinned: boolean("pinned").notNull().default(false),
  bundleWhy: jsonb("bundle_why").$type<string[]>().notNull().default([]),
  firstContactDueAt: timestamp("first_contact_due_at"),
  firstContactAt: timestamp("first_contact_at"),
  siteNotes: text("site_notes"),
  specialInstructions: text("special_instructions"),
  societyFlats: integer("society_flats"),
  perFlatPrice: integer("per_flat_price"),
  amcIncluded: boolean("amc_included").notNull().default(false),
  /** Part B: "on hold – service" while a service hold is active. */
  holdStatus: text("hold_status"),
  mode: text("mode"),
  createdAt: timestamp("created_at").notNull(),
});

/** Segment D / society stakeholder map (S5 "Call the decision maker"). */
export const stakeholders = pgTable("stakeholders", {
  id: serial("id").primaryKey(),
  dealId: integer("deal_id").notNull(),
  name: text("name").notNull(),
  role: text("role").$type<"owner" | "finance" | "operations" | "it" | "other">().notNull().default("other"),
  influence: text("influence").$type<"decision_maker" | "influencer" | "user">().notNull().default("influencer"),
  contacted: boolean("contacted").notNull().default(false),
  createdAt: timestamp("created_at").notNull(),
});

export const tickets = pgTable("tickets", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  channel: text("channel").notNull(),
  source: text("source").$type<"customer" | "telemetry" | "social" | "chatbot">().notNull().default("customer"),
  category: text("category").notNull(),
  subject: text("subject").notNull(),
  description: text("description").notNull(),
  priority: text("priority").$type<"P1" | "P2" | "P3" | "P4">().notNull().default("P3"),
  priorityScore: integer("priority_score").notNull().default(0),
  priorityReasons: jsonb("priority_reasons").$type<string[]>().notNull().default([]),
  priorityOverridden: boolean("priority_overridden").notNull().default(false),
  status: text("status")
    .$type<"open" | "in_progress" | "escalated" | "resolved">()
    .notNull()
    .default("open"),
  sentiment: text("sentiment").$type<"positive" | "neutral" | "negative" | "very_negative">().notNull().default("neutral"),
  isComplaint: boolean("is_complaint").notNull().default(false),
  queue: text("queue").notNull().default("General support"),
  slaDueAt: timestamp("sla_due_at"),
  slaHours: doublePrecision("sla_hours"),
  assignedAgentId: integer("assigned_agent_id"),
  agentReason: jsonb("agent_reason").$type<string[]>().notNull().default([]),
  escalationLevel: integer("escalation_level").notNull().default(0),
  firstResponseAt: timestamp("first_response_at"),
  surveySentAt: timestamp("survey_sent_at"),
  csat: integer("csat"),
  nps: integer("nps"),
  mode: text("mode"),
  createdAt: timestamp("created_at").notNull(),
  resolvedAt: timestamp("resolved_at"),
});

export const devices = pgTable("devices", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  type: text("type").notNull(),
  location: text("location").notNull(),
  status: text("status").$type<"online" | "offline" | "removed">().notNull().default("online"),
  lastSeenAt: timestamp("last_seen_at").notNull(),
});

export const appointments = pgTable("appointments", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  dealId: integer("deal_id"),
  ticketId: integer("ticket_id"),
  type: text("type").$type<"installation" | "site_visit" | "repair" | "preventive">().notNull(),
  technician: text("technician").notNull(),
  scheduledAt: timestamp("scheduled_at").notNull(),
  status: text("status")
    .$type<"scheduled" | "en_route" | "completed" | "missed" | "rescheduled">()
    .notNull()
    .default("scheduled"),
  priority: boolean("priority").notNull().default(false),
  note: text("note"),
  handover: jsonb("handover").$type<HandoverPack | null>(),
  rescheduledFromId: integer("rescheduled_from_id"),
  mode: text("mode"),
  createdAt: timestamp("created_at").notNull(),
});

export type HandoverPack = {
  bundle: string;
  siteFindings: string;
  promises: string[];
  decisionMakers: string[];
  specialInstructions: string;
  preparedBy: string;
};

export const communications = pgTable("communications", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  channel: text("channel").$type<"email" | "whatsapp" | "call" | "in_app">().notNull(),
  direction: text("direction").$type<"outbound" | "inbound">().notNull().default("outbound"),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull(),
  status: text("status")
    .$type<"sent" | "delivered" | "logged" | "suppressed" | "failed" | "blocked">()
    .notNull()
    .default("logged"),
  statusNote: text("status_note"),
  purpose: text("purpose").$type<Purpose>(),
  automationKey: text("automation_key"),
  sentBy: text("sent_by").notNull().default("Automation"),
  mode: text("mode").notNull().default("onesphere"),
  kind: text("kind"),
  repliedAt: timestamp("replied_at"),
  createdAt: timestamp("created_at").notNull(),
});

export const activities = pgTable("activities", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  team: text("team").notNull(),
  type: text("type").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  automationKey: text("automation_key"),
  mode: text("mode").notNull().default("onesphere"),
  createdAt: timestamp("created_at").notNull(),
});

export const automations = pgTable("automations", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
});

export type ConditionResult = { label: string; passed: boolean; value?: string };

export const automationRuns = pgTable("automation_runs", {
  id: serial("id").primaryKey(),
  automationKey: text("automation_key").notNull(),
  customerId: integer("customer_id"),
  triggerEvent: text("trigger_event").notNull(),
  conditions: jsonb("conditions").$type<ConditionResult[]>().notNull().default([]),
  actions: jsonb("actions").$type<string[]>().notNull().default([]),
  humanStep: text("human_step"),
  outcome: text("outcome")
    .$type<"executed" | "pending_approval" | "suppressed" | "skipped">()
    .notNull(),
  mode: text("mode").notNull().default("onesphere"),
  createdAt: timestamp("created_at").notNull(),
});

export const approvals = pgTable("approvals", {
  id: serial("id").primaryKey(),
  automationKey: text("automation_key").notNull(),
  customerId: integer("customer_id"),
  team: text("team").notNull(),
  kind: text("kind").notNull(),
  refId: integer("ref_id"),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  recommendation: text("recommendation").notNull(),
  status: text("status").$type<"pending" | "approved" | "overridden">().notNull().default("pending"),
  decidedBy: text("decided_by"),
  decisionNote: text("decision_note"),
  createdAt: timestamp("created_at").notNull(),
  decidedAt: timestamp("decided_at"),
});

export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  team: text("team").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  severity: text("severity").$type<"info" | "warning" | "critical" | "success">().notNull().default("info"),
  link: text("link"),
  read: boolean("read").notNull().default(false),
  createdAt: timestamp("created_at").notNull(),
});

export const campaigns = pgTable("campaigns", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  product: text("product").notNull(),
  targetSegments: jsonb("target_segments").$type<string[]>().notNull(),
  message: text("message").notNull(),
  mode: text("mode").notNull(),
  sentCount: integer("sent_count").notNull().default(0),
  suppressedCount: integer("suppressed_count").notNull().default(0),
  personalisedCount: integer("personalised_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull(),
});

export const onceFlags = pgTable("once_flags", {
  key: text("key").primaryKey(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const chatMessages = pgTable("chat_messages", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  customerId: integer("customer_id").notNull(),
  role: text("role").$type<"customer" | "bot" | "agent" | "system">().notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").notNull(),
});

/* ───────────────────────── Part B: integrated One HomeSphere system ───────────────────────── */

export type Purpose = "service" | "transactional" | "promotional";
export type ContactChannel = "whatsapp" | "email" | "sms" | "call";

/** Every identifier we hold for a person (HS-ID = customers.hs_id). Mobile in E.164 is the person key. */
export const identities = pgTable("identities", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  kind: text("kind").$type<"mobile" | "email" | "cookie" | "app_id" | "session_token">().notNull(),
  value: text("value").notNull(),
  verified: boolean("verified").notNull().default(false),
  source: text("source").notNull(),
  createdAt: timestamp("created_at").notNull(),
});

export const consents = pgTable("consents", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  channel: text("channel").$type<ContactChannel>().notNull(),
  purpose: text("purpose").$type<Purpose>().notNull(),
  granted: boolean("granted").notNull(),
  changedBy: text("changed_by").notNull(),
  reason: text("reason").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

export const mergeReviews = pgTable("merge_reviews", {
  id: serial("id").primaryKey(),
  survivorId: integer("survivor_id").notNull(),
  candidateId: integer("candidate_id").notNull(),
  matchType: text("match_type").$type<"email" | "name_city">().notNull(),
  evidence: text("evidence").notNull(),
  status: text("status").$type<"pending" | "approved" | "rejected">().notNull().default("pending"),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at"),
  createdAt: timestamp("created_at").notNull(),
});

export type MergeSnapshot = { customer: Record<string, unknown>; leads: { id: number; stage: string; mergedIntoLeadId: number | null }[] };
export type MergeMoved = Record<string, number[]>;

export const mergeLog = pgTable("merge_log", {
  id: serial("id").primaryKey(),
  survivorId: integer("survivor_id").notNull(),
  absorbedId: integer("absorbed_id").notNull(),
  rule: text("rule").notNull(),
  before: jsonb("before").$type<{ survivor: MergeSnapshot; absorbed: MergeSnapshot }>().notNull(),
  after: jsonb("after").$type<{ survivor: Record<string, unknown> }>().notNull(),
  moved: jsonb("moved").$type<MergeMoved>().notNull(),
  mergedBy: text("merged_by").notNull(),
  undoneAt: timestamp("undone_at"),
  undoneBy: text("undone_by"),
  createdAt: timestamp("created_at").notNull(),
});

export type ContextPack = {
  history: string[];
  pagesViewed: string[];
  downloads: string[];
  budget: number | null;
  timeline: string | null;
  scoreReasons: string[];
  consent: string[];
  preferredChannel: string;
};

export const handoffs = pgTable("handoffs", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  leadId: integer("lead_id"),
  dealId: integer("deal_id"),
  priorityTier: text("priority_tier").$type<"Hot" | "Warm">().notNull(),
  slaHours: doublePrecision("sla_hours").notNull(),
  slaDueAt: timestamp("sla_due_at").notNull(),
  contextPack: jsonb("context_pack").$type<ContextPack>().notNull(),
  repId: integer("rep_id"),
  matchScores: jsonb("match_scores").$type<{ repId: number; name: string; score: number; parts: string[] }[]>().notNull().default([]),
  confirmedAt: timestamp("confirmed_at"),
  createdAt: timestamp("created_at").notNull(),
});

export const healthScores = pgTable("health_scores", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  score: integer("score").notNull(),
  reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
  stale: boolean("stale").notNull().default(false),
  createdAt: timestamp("created_at").notNull(),
});

export const priorityLog = pgTable("priority_log", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id"),
  claims: jsonb("claims").$type<{ key: string; level: string; action: string }[]>().notNull(),
  winner: text("winner").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at").notNull(),
});

/** Events received from the seven source systems (data-flow page, staleness rules). */
export const sourceEvents = pgTable("source_events", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  identifier: text("identifier").notNull(),
  customerId: integer("customer_id"),
  type: text("type").notNull(),
  createdAt: timestamp("created_at").notNull(),
});

export const scoreOverrides = pgTable("score_overrides", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id").notNull(),
  leadId: integer("lead_id"),
  field: text("field").notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value").notNull(),
  reason: text("reason").notNull(),
  changedBy: text("changed_by").notNull(),
  createdAt: timestamp("created_at").notNull(),
});

export type TimelineMsg = { channel: string; purpose: string; text: string; reason?: string };

/** Part B scenario timelines (one row per replayed step). */
export const partbSteps = pgTable("partb_steps", {
  id: serial("id").primaryKey(),
  scenario: text("scenario").$type<"A" | "B">().notNull(),
  step: integer("step").notNull(),
  at: timestamp("at").notNull(),
  title: text("title").notNull(),
  event: text("event").notNull(),
  analytics: text("analytics").notNull().default(""),
  rule: text("rule").notNull().default(""),
  codes: jsonb("codes").$type<string[]>().notNull().default([]),
  decision: text("decision").notNull().default(""),
  handoff: text("handoff").notNull().default(""),
  crmUpdates: jsonb("crm_updates").$type<string[]>().notNull().default([]),
  sent: jsonb("sent").$type<TimelineMsg[]>().notNull().default([]),
  blocked: jsonb("blocked").$type<TimelineMsg[]>().notNull().default([]),
  createdAt: timestamp("created_at").notNull(),
}, (t) => [uniqueIndex("partb_steps_scenario_step_uq").on(t.scenario, t.step)]);
