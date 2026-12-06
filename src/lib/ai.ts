import Anthropic from "@anthropic-ai/sdk";

export function aiEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

async function complete(system: string, prompt: string, maxTokens = 400): Promise<string | null> {
  if (!aiEnabled()) return null;
  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 12_000, maxRetries: 1 });
    const res = await client.messages.create({
      model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: prompt }],
    });
    const text = res.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    return text || null;
  } catch {
    return null;
  }
}

export type Sentiment = "positive" | "neutral" | "negative" | "very_negative";

const VERY_NEG = [
  "third time", "3rd time", "fed up", "worst", "unacceptable", "disgusting", "pathetic", "never again",
  "consumer court", "refund", "cheated", "fraud", "social media", "review", "furious", "useless",
];
const NEG = [
  "not working", "stopped", "failed", "didn't arrive", "did not arrive", "late", "complain", "issue",
  "problem", "offline", "angry", "disappointed", "again", "broken", "delay", "no one", "nobody",
];
const POS = ["thank", "great", "love", "excellent", "happy", "awesome", "perfect", "recommend"];

export function ruleSentiment(text: string): Sentiment {
  const t = text.toLowerCase();
  if (VERY_NEG.some((w) => t.includes(w))) return "very_negative";
  const neg = NEG.filter((w) => t.includes(w)).length;
  if (neg >= 2) return "negative";
  if (POS.some((w) => t.includes(w)) && neg === 0) return "positive";
  if (neg === 1) return "negative";
  return "neutral";
}

export async function analyseSentiment(text: string): Promise<{ sentiment: Sentiment; by: "ai" | "rules" }> {
  const out = await complete(
    "You classify customer-service messages for a smart-home company. Reply with exactly one word: positive, neutral, negative, or very_negative. Use very_negative for repeated failures, threats to post reviews, anger or demands for refunds.",
    text,
    5,
  );
  const v = out?.toLowerCase().replace(/[^a-z_]/g, "");
  if (v === "positive" || v === "neutral" || v === "negative" || v === "very_negative") return { sentiment: v, by: "ai" };
  return { sentiment: ruleSentiment(text), by: "rules" };
}

export async function draftProposal(input: {
  customerName: string;
  segment: string;
  city: string;
  bundle: string;
  value: number;
  businessName?: string | null;
  notes?: string;
}): Promise<{ text: string; by: "ai" | "template" }> {
  const ai = await complete(
    "You write short, warm, specific sales proposals for HomeSphere, an Indian smart-home company. Use plain text, at most 140 words, Indian rupee formatting, no markdown headings. Include: what is proposed, why it fits, installation and HomeSphere Care note, and a clear next step.",
    JSON.stringify(input),
    350,
  );
  if (ai) return { text: ai, by: "ai" };
  const who = input.businessName ? `${input.businessName}` : `your home in ${input.city}`;
  return {
    by: "template",
    text: `Proposal for ${input.customerName}\n\nBased on our conversation and site assessment, we recommend the ${input.bundle} for ${who}. The package is priced at ₹${input.value.toLocaleString("en-IN")} including professional installation by a certified HomeSphere technician.\n\nWhy it fits: it covers your main entry points, works from one app, and can be extended later without replacing anything.\n\nEvery installation includes 12 months of HomeSphere Care at no extra cost — cloud storage, remote monitoring and priority support.\n\nNext step: confirm a convenient installation date and we'll lock in this quote for 14 days.`,
  };
}

export async function chatbotReply(
  intent: string,
  message: string,
  facts: string,
): Promise<string | null> {
  return complete(
    "You are HomeSphere's friendly WhatsApp/app support assistant. Answer in at most 70 words, plain text, using only the facts provided. Do not invent order numbers or prices beyond the facts.",
    `Intent: ${intent}\nFacts: ${facts}\nCustomer message: ${message}`,
    200,
  );
}

/** Agent Assist — a suggested reply for a service agent. Template fallback when no API key is set. */
export async function suggestReply(input: {
  customerName: string;
  subject: string;
  description: string;
  entitlement: string;
  priority: string;
  slaHours: number | null;
  kbTitle: string;
  kbSteps: string[];
  complaintNumber?: number;
}): Promise<{ text: string; by: "ai" | "template" }> {
  const ai = await complete(
    "You are drafting a reply for a HomeSphere (Indian smart-home company) service agent to send to a customer. Plain text, at most 110 words, warm and specific, no markdown. Use the knowledge-base steps. Never promise refunds or dates not given in the facts.",
    JSON.stringify(input),
    300,
  );
  if (ai) return { text: ai, by: "ai" };
  const first = input.customerName.split(" ")[0];
  const sorry = input.complaintNumber && input.complaintNumber >= 2 ? `I'm truly sorry — I can see this is the ${input.complaintNumber}${input.complaintNumber === 2 ? "nd" : input.complaintNumber === 3 ? "rd" : "th"} time you've had to contact us, and that isn't the experience you should have. ` : "Thanks for letting us know. ";
  const plan = input.entitlement === "amc" ? "Under your AMC, a technician will reach you within 4 hours if this doesn't fix it. " : input.entitlement === "care" ? "As a HomeSphere Care member you're on priority support. " : "";
  return {
    by: "template",
    text: `Hi ${first}, ${sorry}About “${input.subject}”: please try these quick steps — ${input.kbSteps.slice(0, 3).join("; ")}. ${plan}I'm keeping this ticket open and will update you within ${input.slaHours ?? 24} hours either way.`,
  };
}
