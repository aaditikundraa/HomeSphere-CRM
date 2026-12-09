/**
 * Part B scenario data. Numbers match the presentation deck; edit names here if the deck uses different ones.
 */
export const DAY = 86_400_000;

export const PARTB_REPS = [
  { key: "priya", name: "Priya", role: "field" as const, city: "Delhi NCR", expertise: ["smart_lock"], conversionRate: 0.22, capacity: 37, openDealsSnapshot: 34, maxDealValue: 200_000, specialism: "Smart locks specialist" },
  { key: "arjun", name: "Arjun", role: "field" as const, city: "Delhi NCR", expertise: ["whole_home"], conversionRate: 0.3, capacity: 30, openDealsSnapshot: 18, maxDealValue: 200_000, specialism: "Whole-home automation specialist" },
];

/** Scenario A — the existing lead L-2318 and the anonymous Delhi NCR web visitor. */
export const SCENARIO_A = {
  lead: {
    ref: "L-2318",
    name: "Karan Sethi",
    // Fake number (98xxx 4412), not on any allowlist — nothing real is ever sent to it.
    mobile: "+919800004412",
    mobileDisplay: "+91 98xxx 4412",
    workEmail: "karan.sethi@work-sethi.example.com",
    score: 38,
    stage: "nurture" as const,
    createdDaysAgo: 90,
    source: "Social media ad",
    interest: "smart_lock",
  },
  visitor: {
    cookie: "ck-dl-7f3a9c",
    city: "Delhi NCR",
    personalEmail: "karan.sethi.home@example.com",
    sessionToken: "wa-sess-5d21e8",
  },
  budget: 180_000,
  timeline: "Buying in 4 weeks",
  message: "whole-home consultation, budget ₹1.8 lakh, buying in 4 weeks",
  fit: [
    { label: "City served (Delhi NCR)", pts: 10 },
    { label: "Budget ₹1.8 lakh", pts: 10 },
    { label: "Segment C — Premium Home", pts: 10 },
    { label: "Home owner", pts: 10 },
  ],
  intent: [
    { label: "3 visits (smart lock & camera pages)", pts: 15 },
    { label: "Security guide downloaded", pts: 5 },
    { label: "Consultation request on WhatsApp", pts: 20 },
    { label: "Buying within 4 weeks", pts: 5 },
  ],
  callSlots: ["Tomorrow 10:00", "Tomorrow 12:30", "Tomorrow 17:00"],
};

/** Scenario B — Premium Home customer whose smart lock fails at 20:15. */
export const SCENARIO_B = {
  name: "Ritu Khanna",
  mobile: "+919800007731",
  email: "ritu.khanna@example.com",
  city: "Delhi NCR",
  segment: "C" as const,
  lifetimeValue: 250_000,
  referrals: 3,
  careRenewalInDays: 10,
  appUsageChange: -40,
  priorComplaintsDaysAgo: [6, 12],
  lastCsat: 2,
  valueTier: "Top 5%",
  expectedHealth: 22,
  campaign: { name: "Smart lighting — evening scenes", at: "Tomorrow 10:00", product: "lighting" },
  crossSell: { title: "Smart lighting + hub cross-sell", value: 65_000 },
  engineer: "Rahul Verma (on-call engineer)",
  seniorManager: "Rajesh Bhatia",
  accountOwner: "Sunil Khanna",
  marketingManager: "Ashna (Marketing manager)",
};
