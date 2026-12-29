// Who may use the assistant, and how much. The feature is OFF unless ASK_ALLOWED_EMAILS (the owner's signed-in
// TennisCuts account), ASK_OPEN_TO_ALL=1 (every signed-in account) or ASK_ACCESS_CODE (local testing) is set, so
// deploying this code opens nothing by itself.
//
// Two audiences: the owner (ASK_ALLOWED_EMAILS) gets every tool, including their saved ranking profile. Everyone
// else ("public") gets the general tools only, and no saved profile: nobody else's points book is loaded, so they
// must never be shown the owner's.

import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sha = (s: string) => createHash('sha256').update(s).digest();

export function codeConfigured(): boolean {
  return (process.env.ASK_ACCESS_CODE ?? '').length >= 8;
}

const allowedEmails = () =>
  (process.env.ASK_ALLOWED_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

export const accountsConfigured = () => allowedEmails().length > 0;

/** ASK_OPEN_TO_ALL=1: any signed-in TennisCuts account may use Ask (with the general tools). Unset it to close. */
export const openToAll = () => process.env.ASK_OPEN_TO_ALL === '1';

/** Whether the signed-in account has to be looked up at all. */
export const accountsActive = () => accountsConfigured() || openToAll();

export type Audience = 'owner' | 'public';

export function emailAllowed(email: string | null | undefined): boolean {
  return Boolean(email) && allowedEmails().includes((email as string).trim().toLowerCase());
}

/** What a signed-in account is allowed to see, or null for none. Signed-out visitors never get access this way. */
export function accountAudience(email: string | null | undefined): Audience | null {
  if (emailAllowed(email)) return 'owner';
  if (openToAll() && email) return 'public';
  return null;
}

export function askEnabled(): boolean {
  return codeConfigured() || accountsConfigured() || openToAll();
}

export type Access = { ok: true; who: string; audience: Audience } | { ok: false; status: 401 | 404; error: string };

/** userEmail is the signed-in account's, checked by the caller against the session, never taken from the request. */
export function checkAccess(headers: Headers, userEmail?: string | null): Access {
  if (!askEnabled()) return { ok: false, status: 404, error: 'Not found.' };
  const audience = accountAudience(userEmail);
  // Everyone is counted on their own, so one heavy user cannot use up another person's questions.
  if (audience) return { ok: true, who: audience === 'owner' ? 'account' : `user:${(userEmail as string).trim().toLowerCase()}`, audience };
  if (!codeConfigured()) return { ok: false, status: 404, error: 'Not found.' };
  const supplied = headers.get('x-ask-code') ?? '';
  const ok = timingSafeEqual(sha(supplied), sha(process.env.ASK_ACCESS_CODE as string));
  return ok ? { ok: true, who: 'code', audience: 'owner' } : { ok: false, status: 401, error: 'Wrong access code.' };
}

// ---- limits. Questions per hour is per server process. The token totals are kept in a file locally and in the
// database in production (usage-db.ts), so a restart or redeploy cannot reset the spending cap. (The hard stop is
// the spend limit set in the Anthropic Console.)
const perHour = () => Number(process.env.ASK_MAX_PER_HOUR ?? 60);
// Other people's accounts get smaller allowances, per person.
const publicPerDay = () => Number(process.env.ASK_PUBLIC_PER_DAY ?? 10);
// No separate hourly limit for them unless one is set: the daily limit is the cap.
const publicPerHour = () => Number(process.env.ASK_PUBLIC_PER_HOUR ?? publicPerDay());
const dailyTokens = () => Number(process.env.ASK_DAILY_TOKENS ?? 600_000);
const monthlyTokens = () => Number(process.env.ASK_MONTHLY_TOKENS ?? 6_000_000);

const hits = new Map<string, number[]>();
const today = () => new Date().toISOString().slice(0, 10);

/** Tokens used per day, everyone together. null path = not persisted (tests). */
const usageFile = () => process.env.ASK_USAGE_FILE ?? (process.env.VITEST ? null : path.join(process.cwd(), '.ask-logs', 'usage.json'));
let days: Record<string, number> | null = null;

function loadDays(): Record<string, number> {
  if (days) return days;
  days = {};
  const file = usageFile();
  try {
    if (file && fs.existsSync(file)) days = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, number>;
  } catch {
    // an unreadable file must not turn the cap off: start empty but keep counting
  }
  return days;
}

function saveDays(): void {
  const file = usageFile();
  if (!file || !days) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(days));
  } catch {
    // never let bookkeeping break an answer
  }
}

const monthOf = (day: string) => day.slice(0, 7);

const DAY_MS = 86_400_000;

// Questions being answered right now. Their tokens are not counted yet, so each one holds a share of the cap.
const running = new Map<string, number>();
const RESERVED_PER_RUN = 30_000;
const reserved = () => [...running.values()].reduce((a, b) => a + b, 0) * RESERVED_PER_RUN;

export function startRun(who: string): () => void {
  running.set(who, (running.get(who) ?? 0) + 1);
  return () => {
    const left = (running.get(who) ?? 1) - 1;
    if (left > 0) running.set(who, left);
    else running.delete(who);
  };
}

/** null = allowed, otherwise the reason to say no. */
export function limitReason(who: string, now = Date.now(), audience: Audience = 'owner'): string | null {
  if (hits.size > 2000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < DAY_MS)) hits.delete(k);
  }
  const lastDay = (hits.get(who) ?? []).filter((t) => now - t < DAY_MS);
  hits.set(who, lastDay);
  const recent = lastDay.filter((t) => now - t < 3_600_000);
  if (recent.length >= (audience === 'public' ? publicPerHour() : perHour())) return 'That is a lot of questions in an hour. Try again in a bit.';
  if (audience === 'public' && lastDay.length >= publicPerDay()) return "You've reached today's question limit. It resets tomorrow.";
  if (audience === 'public' && running.has(who)) return 'Still answering your last question. Try again in a moment.';
  const d = loadDays();
  const day = today();
  if ((d[day] ?? 0) + reserved() >= dailyTokens()) return "Today's usage limit is reached. It resets tomorrow.";
  const month = Object.entries(d).filter(([k]) => monthOf(k) === monthOf(day)).reduce((sum, [, v]) => sum + v, 0);
  if (month + reserved() >= monthlyTokens()) return "This month's usage limit is reached. It resets next month, or the limit can be raised on purpose.";
  return null;
}

export function recordQuestion(who: string, now = Date.now()): void {
  hits.set(who, [...(hits.get(who) ?? []), now]);
}

export function recordTokens(_who: string, tokens: number): void {
  const d = loadDays();
  const day = today();
  d[day] = (d[day] ?? 0) + tokens;
  saveDays();
}

/** Replace the in-memory totals with the stored ones (production keeps them in the database). */
export function setTokenDays(stored: Record<string, number>): void {
  days = { ...stored };
}

export function resetLimits(): void {
  hits.clear();
  running.clear();
  days = {};
}
