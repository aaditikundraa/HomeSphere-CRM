/* Line-by-line map of the professor's brief → where the prototype covers it. */
export type CoverageItem = { item: string; automations: string[]; where: string; link?: string; scenario?: string };
export type CoverageSection = { section: string; items: CoverageItem[] };

export const COVERAGE: CoverageSection[] = [
  {
    section: "Assignment requirements",
    items: [
      { item: "3 sub-groups: Marketing, Sales, Service — each with its own workspace & login", automations: [], where: "Register → pick team; sidebar hubs", link: "/register" },
      { item: "5 automation opportunities per sub-group (15 total)", automations: ["M1", "M2", "M3", "M4", "M5", "S1", "S2", "S3", "S4", "S5", "V1", "V2", "V3", "V4", "V5"], where: "Automation studio", link: "/automations" },
      { item: "Automation process: trigger, conditions / decision rules, automated actions, human intervention", automations: [], where: "Flow diagram on every automation page", link: "/automations/V1" },
      { item: "Goal of each automation (relationship-first)", automations: [], where: "Goal + 'How it improves the relationship' on every automation page", link: "/automations/M3" },
      { item: "Data required for each automation", automations: [], where: "Data-required panel on every automation page", link: "/automations/S1" },
      { item: "Metrics to evaluate success", automations: [], where: "Success-metrics panel on every automation page", link: "/automations/V5" },
      { item: "Exact automation flow (≤ 2 slides each)", automations: [], where: "Each automation page is a slide-ready screenshot: flow + goal/data/metrics", link: "/automations/S5" },
      { item: "Principle: improve the relationship, not just reduce effort", automations: ["M3", "V4", "V5", "S5"], where: "Suppression, service holds, health-gated offers, human overrides" },
      { item: "Technology should not make every final decision", automations: [], where: "Approvals inbox + override on every recommendation", link: "/approvals" },
    ],
  },
  {
    section: "§1 Customer journey (non-linear)",
    items: [
      { item: "Enquires but does not buy for months", automations: ["M2"], where: "Dormant-lead re-engagement (45 days)", scenario: "ff-7" },
      { item: "Existing camera customer enquires about smart locks", automations: ["M1", "S1"], where: "Identity match → account owner", scenario: "existing-customer" },
      { item: "Service complaint while eligible for renewal", automations: ["V4", "V5"], where: "Renewal held, released with goodwill after resolution", scenario: "complaint-renewal" },
      { item: "Satisfied customer refers a friend", automations: ["M4"], where: "CSAT ≥ 9 → referral ask → referred lead fast-tracked", scenario: "referral" },
      { item: "Dissatisfied high-value customer targeted by a sales campaign", automations: ["M3", "V4", "S5"], where: "Service hold suppresses campaigns and pauses selling", scenario: "campaign" },
      { item: "One connected journey: Awareness → … → Advocacy", automations: [], where: "Overview journey + Customer 360 timeline", link: "/" },
    ],
  },
  {
    section: "§2 Customer segments",
    items: [
      { item: "A Basic Security — price-sensitive, digital, low-touch", automations: ["M1", "S1", "S5"], where: "Inside sales, financing (EMI) NBA, automated offers" },
      { item: "B Connected Home — cross-sell potential, app users", automations: ["V5", "M2"], where: "Hub / smart-lock offers, Connected-home nurture" },
      { item: "C Premium Home — consultation, high LTV, service-sensitive, referrals", automations: ["S2", "V1", "V4", "M4"], where: "Consultant visits, priority boost, human-approved offers" },
      { item: "D Small Business — multiple decision makers, site visits, contracts, multi-location", automations: ["S1", "S5", "V1", "V5"], where: "Enterprise reps, decision-maker NBA, business desk, new-branch opportunity", scenario: "new-branch" },
    ],
  },
  {
    section: "§3 Acquisition & CRM data",
    items: [
      { item: "10 enquiry sources (search, social, website, comparison sites, exhibitions, referrals, architects, marketplaces, phone, prospect lists)", automations: ["M1", "M4"], where: "New-enquiry form + lead-quality-by-source", link: "/marketing" },
      { item: "Guide download vs ₹2 lakh consultation treated the same", automations: ["M1", "M2", "M5"], where: "Fit + intent scoring", scenario: "guide-vs-consult" },
      { item: "Architects & interior designers", automations: ["M4"], where: "Partner fast-track, status updates, commission approval", scenario: "architect" },
      { item: "Exhibitions & housing-society events", automations: ["M4"], where: "Same-day thank-you + brochure", scenario: "exhibition" },
      { item: "CRM fields used systematically (source, city, products/pages viewed, email opens, ad clicked, purchases, budget, ownership, property, segment, campaign responses)", automations: ["M1", "M2", "M3"], where: "Scoring reasons on every lead" },
    ],
  },
  {
    section: "§4 Marketing problems",
    items: [
      { item: "Lead quality — no accepted MQL definition", automations: ["M1"], where: "Published MQL definition card", link: "/marketing" },
      { item: "Lead nurturing — no behaviour/stage-based programme", automations: ["M2"], where: "5 interest tracks, auto-switching", scenario: "smartlock-browser" },
      { item: "Premium owner gets entry-level ad", automations: ["M3"], where: "Owner personalisation", scenario: "campaign" },
      { item: "Promotions right after a serious complaint", automations: ["M3", "V4"], where: "Service-hold suppression", scenario: "complaint-renewal" },
      { item: "Smart-lock page visitor keeps getting camera ads", automations: ["M2"], where: "Track switch on interest change", scenario: "smartlock-browser" },
      { item: "Handoff — hundreds of leads, no order", automations: ["M5", "S1"], where: "Hot/Warm priority + SLA + context summary", link: "/sales" },
      { item: "Improve quality & timing, not volume", automations: ["M3", "M5"], where: "Frequency cap, rejection feedback loop" },
    ],
  },
  {
    section: "§5–6 Sales process & problems",
    items: [
      { item: "Stages: contact → needs → recommendation → site visit → proposal → negotiation → closure", automations: ["S4"], where: "Pipeline board & stage stepper", link: "/sales/pipeline" },
      { item: "Roles: inside sales, field reps, enterprise reps, technical consultants", automations: ["S1", "S2"], where: "Role chosen by segment/value; consultant auto-booked" },
      { item: "Allocation by geography only; ₹3 L deal to next available rep", automations: ["S1"], where: "Expertise × conversion × workload × deal size", scenario: "business-3l" },
      { item: "Manual reminders; repeated calls; no follow-up; quotes unanswered", automations: ["S3"], where: "Cadence with 48 h duplicate guard", scenario: "ff-3" },
      { item: "'Which five opportunities should I work on today?'", automations: ["S4"], where: "My Top 5 today", link: "/sales" },
      { item: "Pipeline visibility: stage, value, probability, close date, time in stage, lost reason", automations: ["S4"], where: "Auto-updated fields; lost reason mandatory", link: "/sales/pipeline" },
      { item: "Next-best action: site visit, decision maker, revised proposal, financing, consultant, expiring quote", automations: ["S5"], where: "All six implemented with reasons", link: "/sales" },
      { item: "Don't follow recommendations blindly", automations: ["S5"], where: "Accept / override with reason" },
    ],
  },
  {
    section: "§7 Post-purchase channels & requests",
    items: [
      { item: "Channels: app, website, phone, email, WhatsApp, installation technicians, service engineers", automations: ["V1"], where: "One ticket form for every channel", link: "/service" },
      { item: "Installation scheduling, technician visit", automations: ["V3"], where: "Field visits page", link: "/service/visits" },
      { item: "Wi-Fi, camera offline, cloud storage, forgotten password, billing, subscription", automations: ["V2", "V1"], where: "WhatsApp bot + priority rules", link: "/service/chat" },
      { item: "Smart-lock malfunction", automations: ["V1"], where: "Security-critical severity", scenario: "case-3" },
      { item: "Complaint about previous service", automations: ["V1", "V4"], where: "Complaints desk + escalation" },
      { item: "Request to add another device", automations: ["V2", "S1"], where: "Bot creates a Sales lead for the account owner" },
      { item: "~22,000 interactions/month → proactive detection", automations: ["V1"], where: "Telemetry tickets before the customer calls", scenario: "telemetry" },
    ],
  },
  {
    section: "§8 Service problems",
    items: [
      { item: "Case 1 — password question", automations: ["V1", "V2"], where: "P4 → self-service", scenario: "case-1" },
      { item: "Case 2 — restaurant, 1 of 6 cameras offline", automations: ["V1"], where: "P2 → Business desk", scenario: "case-2" },
      { item: "Case 3 — Premium main-door lock at 10:30 pm", automations: ["V1"], where: "P1 → Emergency field team", scenario: "case-3" },
      { item: "Case 4 — third missed installation in a month", automations: ["V3", "V4"], where: "P1 complaint → senior manager", scenario: "case-4" },
      { item: "Processed by arrival time", automations: ["V1"], where: "Before vs after queue", scenario: "all-cases" },
      { item: "Repetitive enquiries", automations: ["V2"], where: "Bot with human handover", link: "/service/chat" },
      { item: "High-risk complaints not identified early; social media first", automations: ["V4"], where: "Sentiment + repeat + social listening", scenario: "social" },
      { item: "Agent sees ticket, not relationship (₹2.5 L spend, 3 referrals, 4th complaint, renewal in 10 days, active cross-sell)", automations: ["V1"], where: "Customer 360 panel on every ticket", link: "/service" },
    ],
  },
  {
    section: "§9 Retention & development",
    items: [
      { item: "8 disengagement indicators (app usage, repeated complaints, low CSAT, Care not renewed, device usage, offer non-response, negative sentiment, devices removed)", automations: ["V5"], where: "Churn score with reasons", scenario: "daily" },
      { item: "Identify churn risk before customers leave", automations: ["V5"], where: "Churn watch + retention tasks", link: "/service" },
      { item: "Camera-only → smart lock", automations: ["V5"], where: "Health-gated offer", scenario: "daily" },
      { item: "Several products → integrated hub", automations: ["V5"], where: "Health-gated offer" },
      { item: "Warranty ending → HomeSphere Care", automations: ["V5"], where: "Offer with account-owner approval", scenario: "ff-7" },
      { item: "Small business opening another branch", automations: ["V5", "S1"], where: "New Sales opportunity", scenario: "new-branch" },
      { item: "Aggressive automated cross-selling damages relationship", automations: ["V5", "M3"], where: "Health gate + 14-day cool-down + frequency cap" },
    ],
  },
  {
    section: "§10 Technology",
    items: [
      { item: "Central CRM, web/app behaviour, email, WhatsApp Business, call centre, pipeline, transactions, tickets, CSAT", automations: [], where: "One shared Postgres database; email live; WhatsApp simulated" },
      { item: "Workflow automation · automated routing", automations: ["S1", "V1", "S3"], where: "Rules engine" },
      { item: "Predictive analytics · lead scoring · propensity", automations: ["M1", "S4", "V5"], where: "Scores with visible reasons" },
      { item: "Churn prediction · recommendation systems · next-best action", automations: ["V5", "S2", "S5"], where: "Churn score, bundle recommender, NBA" },
      { item: "Conversational AI · generative AI · sentiment analysis", automations: ["V2", "S2", "V4"], where: "Bot, proposal drafts, sentiment (Anthropic API or rules fallback)" },
      { item: "'What should happen automatically, under what conditions, using which data, and when should a human intervene?'", automations: [], where: "Answered for all 15 in the Automation studio", link: "/automations" },
    ],
  },
  {
    section: "Beyond the brief (gaps we closed)",
    items: [
      { item: "Single customer ID — no duplicate records", automations: ["M1"], where: "Identity resolution on every enquiry", scenario: "existing-customer" },
      { item: "Marketing ↔ Sales feedback loop", automations: ["M5"], where: "Rejection reasons visible to Marketing", link: "/marketing" },
      { item: "Consent & opt-out (DPDP Act readiness)", automations: ["M3"], where: "Consent flag + suppression", link: "/customers" },
      { item: "Audit trail of every automated decision", automations: [], where: "Automation log", link: "/automations/log" },
      { item: "Before / after comparison", automations: [], where: "Mode switch in the header" },
    ],
  },
];
