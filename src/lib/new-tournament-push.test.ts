import { describe, expect, it } from 'vitest';
import {
  hasStarted,
  newTournamentKey,
  newTournamentPushMessage,
  wantsNewTournament,
  type FreshTournament,
} from './new-tournament-push';

function fresh(name: string, level: string, startDate: string, over: Partial<FreshTournament> = {}): FreshTournament {
  return {
    editionId: `id-${name}`,
    slug: `${name.toLowerCase().replace(/\s+/g, '-')}-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    city: name,
    country: null,
    level,
    startDate,
    year: Number(startDate.slice(0, 4)),
    ...over,
  };
}

describe('wantsNewTournament', () => {
  it('follows the tours a person picked', () => {
    expect(wantsNewTournament(['challenger'], 'Challenger 75')).toBe(true);
    expect(wantsNewTournament(['challenger'], 'ATP 250')).toBe(false);
    expect(wantsNewTournament(['atp', 'challenger'], 'ATP 500')).toBe(true);
  });

  it('never covers ITF or Grand Slam additions', () => {
    expect(wantsNewTournament(['atp', 'challenger', 'itf', 'grandslam'], 'ITF M25')).toBe(false);
    expect(wantsNewTournament(['atp', 'challenger', 'itf', 'grandslam'], 'Grand Slam')).toBe(false);
  });
});

describe('hasStarted', () => {
  it('is false on the start day and before it', () => {
    expect(hasStarted('2027-02-08', '2027-02-08')).toBe(false);
    expect(hasStarted('2027-02-08', '2026-12-12')).toBe(false);
    expect(hasStarted('2026-12-07', '2026-12-12')).toBe(true);
  });
});

describe('newTournamentPushMessage', () => {
  it('returns nothing when nothing was added', () => {
    expect(newTournamentPushMessage([])).toBeNull();
  });

  it('names a single new event and opens its page on the right season', () => {
    const msg = newTournamentPushMessage([fresh('Pau', 'Challenger 125', '2027-02-08')]);
    expect(msg?.title).toBe('New Challenger on the schedule');
    expect(msg?.body).toBe('Pau (Feb 8)');
    expect(msg?.url).toBe('/tournaments/pau-pau?year=2027');
  });

  it('lists the soonest three and folds the rest into "+N more"', () => {
    const rows = [
      fresh('Lille', 'Challenger 125', '2027-02-15'),
      fresh('Pau', 'Challenger 125', '2027-02-08'),
      fresh('Chennai', 'Challenger 50', '2027-02-08'),
      fresh('Zadar', 'Challenger 75', '2027-03-15'),
      fresh('Monza', 'Challenger 125', '2027-04-05'),
    ];
    const msg = newTournamentPushMessage(rows);
    expect(msg?.title).toBe('5 new Challengers on the schedule');
    expect(msg?.body).toBe('Chennai (Feb 8), Pau (Feb 8), Lille (Feb 15) +2 more');
    expect(msg?.url).toBe('/cuts?year=2027');
  });

  it('says "ATP events" for an all-ATP batch and "tournaments" for a mix', () => {
    expect(newTournamentPushMessage([fresh('A', 'ATP 250', '2027-01-04'), fresh('B', 'ATP 500', '2027-01-11')])?.title).toBe(
      '2 new ATP events on the schedule'
    );
    expect(newTournamentPushMessage([fresh('A', 'ATP 250', '2027-01-04'), fresh('B', 'Challenger 75', '2027-01-11')])?.title).toBe(
      '2 new tournaments on the schedule'
    );
  });

  it('keeps the collapse id within what APNs accepts (64 bytes)', () => {
    const msg = newTournamentPushMessage([fresh('Pau', 'Challenger 125', '2027-02-08', { editionId: 'x'.repeat(36) })]);
    expect((msg?.collapseId ?? '').length).toBeLessThanOrEqual(64);
  });
});

describe('newTournamentKey', () => {
  it('is per edition and prefixed so push claims stay apart from email', () => {
    expect(newTournamentKey('abc')).toBe('push:newtour:abc');
  });
});
