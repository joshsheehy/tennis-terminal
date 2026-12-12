import { describe, expect, it, vi } from 'vitest';

// The module reaches the database through push-devices / subscribers; only the
// pure wording and filter are tested here.
vi.mock('./db', () => ({ pool: { query: vi.fn() } }));
vi.mock('./subscribers', () => ({ claimSend: vi.fn(), releaseSend: vi.fn(), ensureSubscriberTables: vi.fn() }));

import { BROADCAST_KEY, EMAIL_KEY, broadcastEmail, broadcastMessage } from './broadcast-new-tournament-alerts';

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

describe('BROADCAST_KEY', () => {
  it('is a push-prefixed, versioned key', () => {
    expect(BROADCAST_KEY).toMatch(/^push:feature:/);
  });
});

describe('broadcastEmail', () => {
  it('links the 2027 calendar and carries the person’s own unsubscribe link', () => {
    const mail = broadcastEmail('https://tenniscuts.com', 'tok123');
    expect(mail.html).toContain('https://tenniscuts.com/cuts?year=2027');
    expect(mail.html).toContain('/api/unsubscribe?token=tok123');
    expect(mail.text).toContain('/api/unsubscribe?token=tok123');
  });

  it('does not tell an email-only account that emails will follow', () => {
    const mail = broadcastEmail('https://tenniscuts.com', 't');
    expect(mail.text).toContain('iPhone app');
    expect(mail.text).not.toMatch(/we.ll email you/i);
  });

  it('is claimed under its own key, apart from the push announcement', () => {
    expect(EMAIL_KEY).not.toBe(BROADCAST_KEY);
    expect(EMAIL_KEY).toMatch(/^email:feature:/);
  });
});
