// ATP ranking points by tier and round, for singles and doubles.
//
// Sources and how much to trust each row:
//   * Challenger singles + doubles: Wikipedia "ATP Challenger Tour" (2025 table; main-draw values
//     match the ATP rankings FAQ for 2026). VERIFIED by plan-test.ts against a real player's own ATP
//     ranking breakdown: every point-bearing result (singles and doubles) matches the table at the
//     stored tier of that event. This includes the qualifier bonus on top of the round reached, and a
//     final-qualifying-round loss (Q2); a first-qualifying-round loss (Q1) is 0. It covers Challenger
//     50/75/100/125 and ITF M25 doubles; Challenger 175 and the singles main draw at 50/100/125 are
//     unconfirmed by that player's results, but come from the same published tables.
//   * ITF M15/M25 main draw: ATP rankings FAQ 2026 (doubles use the same values: QF = 3 seen in
//     Josh's M25 Dallas doubles result). Qualifying bonuses for ITF are approximate.
//   * ATP Tour / Grand Slam singles main draw: ATP rankings FAQ 2026. Their qualifying values
//     and ALL ATP-level doubles values are APPROXIMATE (the FAQ page did not print them in a
//     readable table) — `verified: false`.
// Doubles points are per player.
// Counting rule (ATP FAQ): best 18 results count, for singles and for doubles.

export type Tour = 'singles' | 'doubles';
export type Result = 'W' | 'F' | 'SF' | 'QF' | 'R16' | 'R32' | 'Q2' | 'Q1';

type Row = { W: number; F: number; SF: number; QF: number; R16: number; R32: number };
type QualRow = { Q: number; Q2: number; Q1: number };

export const COUNTING_RESULTS = 18;

const SINGLES: Record<string, { main: Row; qual: QualRow; verified: boolean }> = {
  'Challenger 175': { main: { W: 175, F: 90, SF: 50, QF: 25, R16: 13, R32: 0 }, qual: { Q: 6, Q2: 3, Q1: 0 }, verified: true },
  'Challenger 125': { main: { W: 125, F: 64, SF: 35, QF: 16, R16: 8, R32: 0 }, qual: { Q: 5, Q2: 3, Q1: 0 }, verified: true },
  'Challenger 100': { main: { W: 100, F: 50, SF: 25, QF: 14, R16: 7, R32: 0 }, qual: { Q: 4, Q2: 2, Q1: 0 }, verified: true },
  'Challenger 75': { main: { W: 75, F: 44, SF: 22, QF: 12, R16: 6, R32: 0 }, qual: { Q: 4, Q2: 2, Q1: 0 }, verified: true },
  'Challenger 50': { main: { W: 50, F: 25, SF: 14, QF: 8, R16: 4, R32: 0 }, qual: { Q: 3, Q2: 1, Q1: 0 }, verified: true },
  'ITF M25': { main: { W: 25, F: 14, SF: 7, QF: 3, R16: 1, R32: 0 }, qual: { Q: 3, Q2: 1, Q1: 0 }, verified: false },
  'ITF M15': { main: { W: 15, F: 8, SF: 4, QF: 2, R16: 1, R32: 0 }, qual: { Q: 2, Q2: 1, Q1: 0 }, verified: false },
  'ATP 250': { main: { W: 250, F: 165, SF: 100, QF: 50, R16: 25, R32: 13 }, qual: { Q: 13, Q2: 7, Q1: 0 }, verified: false },
  'ATP 500': { main: { W: 500, F: 330, SF: 200, QF: 100, R16: 50, R32: 25 }, qual: { Q: 25, Q2: 13, Q1: 0 }, verified: false },
  'ATP 1000': { main: { W: 1000, F: 650, SF: 400, QF: 200, R16: 100, R32: 50 }, qual: { Q: 30, Q2: 16, Q1: 0 }, verified: false },
  'Grand Slam': { main: { W: 2000, F: 1300, SF: 800, QF: 400, R16: 200, R32: 100 }, qual: { Q: 30, Q2: 16, Q1: 0 }, verified: false },
};

// Doubles (per player). R16 = a first-round loss in a 16-team draw = 0 points at Challenger level.
const DOUBLES: Record<string, { main: Row; verified: boolean }> = {
  'Challenger 175': { main: { W: 175, F: 100, SF: 60, QF: 32, R16: 0, R32: 0 }, verified: true },
  'Challenger 125': { main: { W: 125, F: 75, SF: 45, QF: 25, R16: 0, R32: 0 }, verified: true },
  'Challenger 100': { main: { W: 100, F: 60, SF: 36, QF: 20, R16: 0, R32: 0 }, verified: true },
  'Challenger 75': { main: { W: 75, F: 50, SF: 30, QF: 16, R16: 0, R32: 0 }, verified: true },
  'Challenger 50': { main: { W: 50, F: 30, SF: 17, QF: 9, R16: 0, R32: 0 }, verified: true },
  'ITF M25': { main: { W: 25, F: 14, SF: 7, QF: 3, R16: 1, R32: 0 }, verified: false },
  'ITF M15': { main: { W: 15, F: 8, SF: 4, QF: 2, R16: 1, R32: 0 }, verified: false },
  'ATP 250': { main: { W: 250, F: 150, SF: 90, QF: 45, R16: 0, R32: 0 }, verified: false },
  'ATP 500': { main: { W: 500, F: 300, SF: 180, QF: 90, R16: 45, R32: 0 }, verified: false },
  'ATP 1000': { main: { W: 1000, F: 600, SF: 360, QF: 180, R16: 90, R32: 0 }, verified: false },
  'Grand Slam': { main: { W: 2000, F: 1200, SF: 720, QF: 360, R16: 180, R32: 90 }, verified: false },
};

export function knownTier(tier: string): boolean {
  return tier in SINGLES;
}

export function tierVerified(tier: string, tour: Tour): boolean {
  return (tour === 'singles' ? SINGLES[tier]?.verified : DOUBLES[tier]?.verified) ?? false;
}

/**
 * Points for one result.
 * route 'M' = direct main draw, 'Q' = went through qualifying (singles only).
 * A player who qualified gets the qualifying bonus on top of the round he reached.
 */
export function pointsFor(tour: Tour, tier: string, result: Result, route: 'M' | 'Q' = 'M'): number {
  if (tour === 'doubles') {
    const t = DOUBLES[tier];
    if (!t) return 0;
    return result === 'Q1' || result === 'Q2' ? 0 : t.main[result] ?? 0;
  }
  const t = SINGLES[tier];
  if (!t) return 0;
  if (result === 'Q1') return t.qual.Q1;
  if (result === 'Q2') return t.qual.Q2;
  return (t.main[result] ?? 0) + (route === 'Q' ? t.qual.Q : 0);
}
