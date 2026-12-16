import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ingestAllowed } from './ingest-auth';

const KEY = 'k'.repeat(32);
const req = (headers: Record<string, string>) => new NextRequest('https://tenniscuts.com/api/rank-breakdowns', { method: 'POST', headers });

afterEach(() => vi.unstubAllEnvs());

describe('ingestAllowed', () => {
  it('accepts the ingest key, the admin secret and the cron bearer, nothing else', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RANK_INGEST_KEY', KEY);
    vi.stubEnv('ADMIN_SECRET', 'admin-secret-value');
    expect(ingestAllowed(req({ 'x-ingest-key': KEY }))).toBe(true);
    expect(ingestAllowed(req({ 'x-admin-secret': 'admin-secret-value' }))).toBe(true);
    expect(ingestAllowed(req({ authorization: 'Bearer admin-secret-value' }))).toBe(true);
    expect(ingestAllowed(req({}))).toBe(false);
    expect(ingestAllowed(req({ 'x-ingest-key': 'wrong' + KEY }))).toBe(false);
    expect(ingestAllowed(req({ 'x-ingest-key': KEY.slice(1) }))).toBe(false);
  });
  it('refuses everything when no key is configured, and ignores a short key', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RANK_INGEST_KEY', 'short');
    vi.stubEnv('ADMIN_SECRET', '');
    expect(ingestAllowed(req({ 'x-ingest-key': 'short' }))).toBe(false);
    expect(ingestAllowed(req({ 'x-ingest-key': '' }))).toBe(false);
    expect(ingestAllowed(req({ 'x-admin-secret': '' }))).toBe(false);
  });
});
