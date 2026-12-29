// Limits for the public alert signup form. Kept in memory: the site runs as one server process.
// Every email it sends comes out of the same quota as the sign-in codes, so they share a daily ceiling.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
// Loose on purpose: players at one hotel or club share an address.
export const REQUESTS_PER_IP_PER_HOUR = 30;
export const EMAILS_PER_DAY = 60;

const requests = new Map<string, number[]>();
const linkSent = new Map<string, number>();
let sent: number[] = [];

export function allowRequest(ip: string, now = Date.now()): boolean {
  if (requests.size > 5000) requests.clear();
  const recent = (requests.get(ip) ?? []).filter((t) => now - t < HOUR_MS);
  if (recent.length >= REQUESTS_PER_IP_PER_HOUR) return false;
  requests.set(ip, [...recent, now]);
  return true;
}

/** Take one email out of today's allowance. */
export function takeEmail(now = Date.now()): boolean {
  sent = sent.filter((t) => now - t < DAY_MS);
  if (sent.length >= EMAILS_PER_DAY) return false;
  sent.push(now);
  return true;
}

/** One settings link per address per day. */
export function takeManageLink(email: string, now = Date.now()): boolean {
  if (now - (linkSent.get(email) ?? -DAY_MS) < DAY_MS) return false;
  if (!takeEmail(now)) return false;
  if (linkSent.size > 5000) linkSent.clear();
  linkSent.set(email, now);
  return true;
}

export function resetSignupLimits(): void {
  requests.clear();
  linkSent.clear();
  sent = [];
}
