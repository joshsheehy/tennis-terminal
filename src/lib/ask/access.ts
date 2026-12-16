// Who may use the assistant, and how much. The feature is OFF unless ASK_ACCESS_CODE is set, so deploying
// this code opens nothing by itself.

import { createHash, timingSafeEqual } from 'node:crypto';

const sha = (s: string) => createHash('sha256').update(s).digest();

export function askEnabled(): boolean {
  return (process.env.ASK_ACCESS_CODE ?? '').length >= 8;
}

export type Access = { ok: true; who: string } | { ok: false; status: 401 | 404; error: string };

export function checkAccess(headers: Headers): Access {
  if (!askEnabled()) return { ok: false, status: 404, error: 'Not found.' };
  const supplied = headers.get('x-ask-code') ?? '';
  const ok = timingSafeEqual(sha(supplied), sha(process.env.ASK_ACCESS_CODE as string));
  return ok ? { ok: true, who: 'code' } : { ok: false, status: 401, error: 'Wrong access code.' };
}

// ---- limits (per server process; enough for private testing)
const perHour = () => Number(process.env.ASK_MAX_PER_HOUR ?? 60);
const dailyTokens = () => Number(process.env.ASK_DAILY_TOKENS ?? 600_000);

const hits = new Map<string, number[]>();
const spend = new Map<string, { day: string; tokens: number }>();
const today = () => new Date().toISOString().slice(0, 10);

/** null = allowed, otherwise the reason to say no. */
export function limitReason(who: string, now = Date.now()): string | null {
  const recent = (hits.get(who) ?? []).filter((t) => now - t < 3_600_000);
  hits.set(who, recent);
  if (recent.length >= perHour()) return 'That is a lot of questions in an hour. Try again in a bit.';
  const s = spend.get(who);
  if (s && s.day === today() && s.tokens >= dailyTokens()) return "Today's usage limit is reached. It resets tomorrow.";
  return null;
}

export function recordQuestion(who: string, now = Date.now()): void {
  hits.set(who, [...(hits.get(who) ?? []), now]);
}

export function recordTokens(who: string, tokens: number): void {
  const s = spend.get(who);
  spend.set(who, s && s.day === today() ? { day: s.day, tokens: s.tokens + tokens } : { day: today(), tokens });
}

export function resetLimits(): void {
  hits.clear();
  spend.clear();
}
