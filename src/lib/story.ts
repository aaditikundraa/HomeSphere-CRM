/* The three header tabs tell one story for the class:
 *   Before  → the initial problem statement (HomeSphere before the project)
 *   Part 1  → what One HomeSphere changed: 15 automations, one problem each
 *   Part 2  → what the integrated system changed: the problems that remained when 15 automations ran side by side
 */

export type Problem = { problem: string; example?: string };
export type ProblemGroup = { team: "Marketing" | "Sales" | "Service" | "Retention" | "Across teams"; color: string; problems: Problem[] };

export const COMPANY = {
  name: "HomeSphere",
  summary:
    "An Indian smart-home company selling cameras, smart locks, hubs, lighting and the HomeSphere Care plan to four segments — A Basic Security, B Connected Home, C Premium Home and D Small Business — through ten enquiry sources and seven post-purchase channels (app, website, phone, email, WhatsApp, installation technicians, service engineers).",
  ask: "What should happen automatically, under what conditions, using which data, and when should a human intervene — so that every automation improves the relationship, not just the effort?",
};

export const BEFORE: ProblemGroup[] = [
  {
    team: "Marketing",
    color: "#5C2F8C",
    problems: [
      { problem: "No agreed definition of a qualified lead (MQL).", example: "A guide download and a ₹2 lakh consultation request were treated the same." },
      { problem: "No nurture programme based on behaviour or stage.", example: "A smart-lock page visitor kept getting camera ads." },
      { problem: "Broad campaigns to everyone on the list.", example: "A Premium owner got an entry-level ad; promotions went out right after a serious complaint." },
      { problem: "Hundreds of leads handed to Sales with no order, priority or context." },
      { problem: "No feedback from Sales on which leads were good or bad." },
    ],
  },
  {
    team: "Sales",
    color: "#31318C",
    problems: [
      { problem: "Leads allocated by geography only.", example: "A ₹3 lakh business deal went to the next available rep." },
      { problem: "Proposals and site visits arranged by hand; no reason for the bundle recommended." },
      { problem: "Manual reminders: repeated calls, no follow-up, quotations left unanswered." },
      { problem: "No view of which five opportunities to work on today; pipeline fields out of date." },
      { problem: "No next-best action (site visit, decision maker, revised proposal, financing, consultant, expiring quote)." },
    ],
  },
  {
    team: "Service",
    color: "#3F9A96",
    problems: [
      { problem: "Every channel worked separately; tickets handled first-come-first-served.", example: "A Premium main-door lock at 10:30 pm waited behind a password question." },
      { problem: "Repetitive questions (password, Wi-Fi, billing) took agents' time." },
      { problem: "Installations missed or rescheduled; technicians asked the same questions again." },
      { problem: "High-risk complaints spotted late — sometimes first on social media." },
      { problem: "Agents saw the ticket, not the relationship.", example: "₹2.5 lakh spend, 3 referrals, 4th complaint, renewal in 10 days and an active cross-sell — invisible." },
    ],
  },
  {
    team: "Retention",
    color: "#a16207",
    problems: [
      { problem: "Churn noticed only after customers left; eight warning signs not tracked." },
      { problem: "Aggressive automated cross-selling to customers who were unhappy." },
    ],
  },
];

export type Change = { code: string; problem: string; change: string };
export const PART1: { team: string; color: string; changes: Change[] }[] = [
  {
    team: "Marketing",
    color: "#5C2F8C",
    changes: [
      { code: "M1", problem: "No MQL definition", change: "Fit + intent score with visible reasons; published MQL threshold." },
      { code: "M2", problem: "No behaviour-based nurture", change: "Five interest tracks that switch when behaviour changes; 45-day dormant re-engagement." },
      { code: "M3", problem: "Broad campaigns", change: "Personalised by what the customer owns; suppressed during service holds; 2-per-week frequency cap." },
      { code: "M4", problem: "Unordered hand-off", change: "MQL hand-off to Sales with a Hot/Warm priority, an SLA and a context summary." },
      { code: "M5", problem: "No Sales feedback", change: "Rejected leads need a reason and go back to nurture; reasons tune the scoring." },
    ],
  },
  {
    team: "Sales",
    color: "#31318C",
    changes: [
      { code: "S1", problem: "Geography-only allocation", change: "Rep match on expertise, conversion, workload, deal size, city and industry." },
      { code: "S2", problem: "Manual proposals", change: "Bundle recommender with “why this bundle”; consultant auto-booked for Premium; proposal draft." },
      { code: "S3", problem: "Missed follow-ups", change: "Follow-up and quotation cadence with a 48-hour duplicate guard." },
      { code: "S4", problem: "No daily focus", change: "My Top 5 today and a self-updating pipeline (stage, value, probability, time in stage)." },
      { code: "S5", problem: "No next-best action", change: "Six next-best actions with reasons; the rep can accept or override with a reason." },
    ],
  },
  {
    team: "Service",
    color: "#3F9A96",
    changes: [
      { code: "V1", problem: "First-come-first-served", change: "One intake for every channel; P1–P4 by severity, segment, entitlement and time; Customer 360 beside the ticket." },
      { code: "V2", problem: "Repetitive questions", change: "WhatsApp self-service bot with human hand-over; Agent Assist on every ticket." },
      { code: "V3", problem: "Missed installations", change: "Visit reminders, handover pack from Sales, onboarding on day 3 / 7 / 30." },
      { code: "V4", problem: "Risk spotted late", change: "Sentiment + repeat complaints + value → escalation ladder and a cross-team service hold." },
      { code: "V5", problem: "Churn noticed late", change: "Churn score from eight signals; growth offers only when the customer is healthy." },
    ],
  },
];

/** What still went wrong when the 15 automations ran side by side — the Part 2 brief. */
export const PART2_PROBLEMS: { problem: string; example: string; engine: string; codes: string[] }[] = [
  { problem: "The same person existed several times.", example: "A web visitor, an email lead and a WhatsApp chat were three records with three owners.", engine: "Identity & Customer 360", codes: ["M1", "V1"] },
  { problem: "Each automation decided on its own whether to message.", example: "Nurture, a sales reminder and a renewal offer could all reach the customer on the same day.", engine: "Contact policy", codes: ["M2", "M3", "S3", "V5"] },
  { problem: "Nobody owned the customer between teams.", example: "Marketing kept nurturing a lead that Sales was already working.", engine: "Ownership & hand-off", codes: ["M4", "S1"] },
  { problem: "Offers went to customers who were unhappy.", example: "Three different offer rules each judged “happy” differently, and CSAT was on two scales.", engine: "Health score & gate", codes: ["M3", "S5", "V5"] },
  { problem: "Rules collided with no tie-breaker.", example: "A P1 lock failure and a cross-sell call landed in the same hour.", engine: "Priority resolver", codes: ["V1", "V4", "S5", "M3"] },
  { problem: "Stale or missing data drove automated decisions.", example: "An offer fired on devices that had been silent for weeks; renewals used day-old billing.", engine: "Staleness rules", codes: ["V5"] },
];
