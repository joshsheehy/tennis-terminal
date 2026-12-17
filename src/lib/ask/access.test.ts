import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountAudience, askEnabled, checkAccess, limitReason, recordQuestion, recordTokens, resetLimits } from './access';

const headers = (code?: string) => new Headers(code === undefined ? {} : { 'x-ask-code': code });

describe('access gate', () => {
  const saved = { ...process.env };
  beforeEach(() => resetLimits());
  afterEach(() => {
    process.env = { ...saved };
  });

  it('is off, and looks like a missing page, when no code is configured', () => {
    delete process.env.ASK_ACCESS_CODE;
    expect(askEnabled()).toBe(false);
    expect(checkAccess(headers('anything'))).toEqual({ ok: false, status: 404, error: 'Not found.' });
  });

  it('refuses a too-short code, so a typo in the setting cannot open it', () => {
    process.env.ASK_ACCESS_CODE = 'abc';
    expect(askEnabled()).toBe(false);
  });

  it('rejects a wrong or missing code and accepts the right one', () => {
    process.env.ASK_ACCESS_CODE = 'correct-horse-battery';
    expect(checkAccess(headers('nope'))).toMatchObject({ ok: false, status: 401 });
    expect(checkAccess(headers())).toMatchObject({ ok: false, status: 401 });
    expect(checkAccess(headers('correct-horse-battery'))).toMatchObject({ ok: true });
  });

  it('limits questions per hour', () => {
    process.env.ASK_MAX_PER_HOUR = '3';
    const t = Date.now();
    for (let i = 0; i < 3; i++) {
      expect(limitReason('me', t)).toBeNull();
      recordQuestion('me', t);
    }
    expect(limitReason('me', t)).toMatch(/hour/);
    expect(limitReason('me', t + 3_600_001)).toBeNull(); // the window slides
    expect(limitReason('someone-else', t)).toBeNull();
  });

  it('stops for the day once the token budget is spent', () => {
    process.env.ASK_DAILY_TOKENS = '1000';
    expect(limitReason('me')).toBeNull();
    recordTokens('me', 600);
    expect(limitReason('me')).toBeNull();
    recordTokens('me', 600);
    expect(limitReason('me')).toMatch(/limit/i);
  });

  it('stops for the month at the monthly budget even when each day is under its own', () => {
    process.env.ASK_DAILY_TOKENS = '1000000';
    process.env.ASK_MONTHLY_TOKENS = '1000';
    recordTokens('me', 600);
    expect(limitReason('me')).toBeNull();
    recordTokens('me', 600);
    expect(limitReason('me')).toMatch(/month/i);
  });

  it('keeps counting across a server restart, so a restart cannot reset the cap', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-usage-'));
    process.env.ASK_USAGE_FILE = path.join(dir, 'usage.json');
    process.env.ASK_DAILY_TOKENS = '1000';
    vi.resetModules();
    const first = await import('./access');
    first.recordTokens('me', 700);
    vi.resetModules();
    const second = await import('./access'); // a fresh process: nothing in memory
    expect(second.limitReason('me')).toBeNull();
    second.recordTokens('me', 700);
    vi.resetModules();
    const third = await import('./access');
    expect(third.limitReason('me')).toMatch(/limit/i);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('signed-in accounts', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('lets an allowed account in without a code, and shows nothing to anyone else', () => {
    delete process.env.ASK_ACCESS_CODE;
    process.env.ASK_ALLOWED_EMAILS = 'owner@example.com';
    expect(checkAccess(new Headers(), 'Owner@Example.com')).toEqual({ ok: true, who: 'account', audience: 'owner' });
    expect(checkAccess(new Headers(), 'someone@example.com')).toMatchObject({ ok: false, status: 404 });
    expect(checkAccess(new Headers({ 'x-ask-code': 'anything-at-all' }))).toMatchObject({ ok: false, status: 404 });
  });

  it('is off when neither is configured', () => {
    delete process.env.ASK_ACCESS_CODE;
    delete process.env.ASK_ALLOWED_EMAILS;
    expect(askEnabled()).toBe(false);
    expect(checkAccess(new Headers(), 'owner@example.com')).toMatchObject({ ok: false, status: 404 });
  });
});

describe('open to everyone signed in', () => {
  const env = { ...process.env };
  beforeEach(() => resetLimits());
  afterEach(() => {
    process.env = { ...env };
  });

  it('is off by default: a signed-in stranger sees nothing', () => {
    delete process.env.ASK_ACCESS_CODE;
    process.env.ASK_ALLOWED_EMAILS = 'owner@example.com';
    delete process.env.ASK_OPEN_TO_ALL;
    expect(accountAudience('stranger@example.com')).toBeNull();
    expect(checkAccess(new Headers(), 'stranger@example.com')).toMatchObject({ ok: false, status: 404 });
  });

  it('turns on with ASK_OPEN_TO_ALL=1 alone, and gives other accounts the public audience', () => {
    delete process.env.ASK_ACCESS_CODE;
    delete process.env.ASK_ALLOWED_EMAILS;
    process.env.ASK_OPEN_TO_ALL = '1';
    expect(askEnabled()).toBe(true);
    expect(checkAccess(new Headers(), 'Sam@Example.com')).toEqual({ ok: true, who: 'user:sam@example.com', audience: 'public' });
  });

  it('keeps the owner as the owner, and signed-out visitors out', () => {
    delete process.env.ASK_ACCESS_CODE;
    process.env.ASK_ALLOWED_EMAILS = 'owner@example.com';
    process.env.ASK_OPEN_TO_ALL = '1';
    expect(accountAudience('owner@example.com')).toBe('owner');
    expect(checkAccess(new Headers(), 'owner@example.com')).toMatchObject({ ok: true, audience: 'owner' });
    expect(checkAccess(new Headers(), null)).toMatchObject({ ok: false, status: 404 });
    expect(accountAudience(undefined)).toBeNull();
  });

  it('only the exact flag value opens it', () => {
    delete process.env.ASK_ACCESS_CODE;
    delete process.env.ASK_ALLOWED_EMAILS;
    for (const v of ['0', 'true', '', 'yes']) {
      process.env.ASK_OPEN_TO_ALL = v;
      expect(askEnabled()).toBe(false);
    }
  });

  it('counts each person on their own, with smaller allowances than the owner', () => {
    process.env.ASK_PUBLIC_PER_HOUR = '2';
    process.env.ASK_PUBLIC_PER_DAY = '3';
    const t = 1_800_000_000_000;
    recordQuestion('user:a@x.com', t);
    recordQuestion('user:a@x.com', t);
    expect(limitReason('user:a@x.com', t + 1000, 'public')).toMatch(/hour/);
    expect(limitReason('user:b@x.com', t + 1000, 'public')).toBeNull(); // someone else is unaffected
    expect(limitReason('account', t + 1000, 'owner')).toBeNull(); // so is the owner
    // an hour later the hourly limit clears, but the day's total still counts
    recordQuestion('user:a@x.com', t + 3_700_000);
    expect(limitReason('user:a@x.com', t + 3_800_000, 'public')).toMatch(/today/);
    expect(limitReason('user:a@x.com', t + 86_400_000 + 4_000_000, 'public')).toBeNull();
  });
});
