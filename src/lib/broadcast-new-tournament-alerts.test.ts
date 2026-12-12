import { describe, expect, it, vi } from 'vitest';

// The module reaches the database through push-devices / subscribers; only the
// pure wording and filter are tested here.
vi.mock('./db', () => ({ pool: { query: vi.fn() } }));
vi.mock('./subscribers', () => ({ claimSend: vi.fn(), releaseSend: vi.fn() }));

import { BROADCAST_KEY, broadcastMessage, followsTourEvents } from './broadcast-new-tournament-alerts';

describe('broadcastMessage', () => {
  it('says the option was turned on only when it was', () => {
    expect(broadcastMessage(true).body).toContain('We turned on alerts');
    expect(broadcastMessage(false).body).not.toContain('turned on');
  });

  it('opens next season’s calendar and fits an APNs collapse id', () => {
    const msg = broadcastMessage(true);
    expect(msg.url).toBe('/cuts?year=2027');
    expect((msg.collapseId ?? '').length).toBeLessThanOrEqual(64);
  });
});

describe('followsTourEvents', () => {
  it('needs ATP or Challenger among the tours', () => {
    expect(followsTourEvents(['challenger'])).toBe(true);
    expect(followsTourEvents(['atp'])).toBe(true);
    expect(followsTourEvents(['itf', 'grandslam'])).toBe(false);
  });
});

describe('BROADCAST_KEY', () => {
  it('is a push-prefixed, versioned key', () => {
    expect(BROADCAST_KEY).toMatch(/^push:feature:/);
  });
});
