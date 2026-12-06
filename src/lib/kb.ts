/** Knowledge base used by Agent Assist (V2/V1). Static, no external service. */
export type KbArticle = { id: string; title: string; categories: string[]; keywords: string[]; steps: string[] };

export const KB: KbArticle[] = [
  { id: "KB-101", title: "Camera shows offline in the app", categories: ["camera_offline"], keywords: ["camera", "offline", "no video", "disconnected"], steps: ["Check the camera's power LED (solid blue = powered)", "Restart the router, then the camera (hold reset 3 s)", "Confirm the 2.4 GHz Wi-Fi band is on", "If still offline after 10 minutes, book a technician"] },
  { id: "KB-102", title: "All cameras offline at a site", categories: ["all_cameras_offline"], keywords: ["all cameras", "every camera", "nvr", "outage"], steps: ["Check the site's internet connection and NVR power", "Look for a power cut or tripped MCB on the camera circuit", "Escalate to the field team as P1 if the site has no coverage"] },
  { id: "KB-103", title: "Smart lock not responding", categories: ["lock_malfunction"], keywords: ["lock", "jammed", "keypad", "not opening"], steps: ["Use the mechanical key or the 9 V emergency terminal", "Check battery level in the app (replace at ≤ 20%)", "Re-pair the lock from Settings → Devices", "If the motor is jammed, send a technician the same day"] },
  { id: "KB-104", title: "Replacing smart-lock batteries", categories: ["lock_malfunction", "technician_visit"], keywords: ["battery", "low battery", "aa"], steps: ["Slide off the inside cover", "Replace all 4 AA alkaline batteries at once", "Codes and fingerprints are kept during the swap"] },
  { id: "KB-105", title: "Device won't connect to Wi-Fi", categories: ["wifi"], keywords: ["wifi", "wi-fi", "router", "network", "connect"], steps: ["Move the phone close to the device during setup", "Use the 2.4 GHz network (5 GHz is not supported)", "Avoid special characters in the Wi-Fi password", "Factory-reset the device and add it again"] },
  { id: "KB-106", title: "Resetting your HomeSphere password", categories: ["password"], keywords: ["password", "login", "otp", "sign in"], steps: ["Tap 'Forgot password' on the sign-in screen", "Enter the registered mobile number to receive an OTP", "Set a new password of 8+ characters"] },
  { id: "KB-107", title: "Cloud recordings missing", categories: ["cloud_storage"], keywords: ["cloud", "recording", "footage", "storage", "clips"], steps: ["Check the Care plan is active (cloud storage needs Care)", "Confirm motion recording is on for that camera", "Recordings older than 30 days are deleted automatically"] },
  { id: "KB-108", title: "Billing and invoices", categories: ["billing", "subscription"], keywords: ["invoice", "bill", "charged", "refund", "renewal", "payment"], steps: ["Invoices are in the app under Account → Billing", "Care renews automatically; turn off auto-renew there", "Refunds reach the original payment method in 5–7 working days"] },
  { id: "KB-109", title: "Installation status and rescheduling", categories: ["installation_status", "installation_scheduling"], keywords: ["installation", "technician", "slot", "reschedule", "visit"], steps: ["Share the booked slot and the technician's name", "Offer the next priority slot if the customer wants to move it", "A missed visit triggers an apology and a priority slot automatically"] },
  { id: "KB-110", title: "Handling a complaint", categories: ["complaint"], keywords: ["complaint", "fed up", "unacceptable", "again", "refund", "review"], steps: ["Acknowledge and apologise without excuses", "Name the owner (senior manager) and a time for the next update", "Pause promotions — the service hold does this automatically", "Close the loop with a call once fixed"] },
];

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);

/** Best article for a ticket: category match first, then keyword overlap. */
export function findArticle(category: string, text: string): KbArticle {
  const t = text.toLowerCase();
  const scored = KB.map((a) => ({ a, s: (a.categories.includes(category) ? 10 : 0) + a.keywords.filter((k) => t.includes(k)).length * 2 }));
  scored.sort((x, y) => y.s - x.s);
  return scored[0].a;
}

/** Jaccard similarity on words — used to find similar resolved tickets. */
export function similarity(a: string, b: string) {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}
