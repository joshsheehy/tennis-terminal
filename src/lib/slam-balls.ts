// The Slams have no ProTennisLive detail sheet, so their ball is kept here (main
// draw, men). Researched 2026-12-30: Dunlop (AO), Wilson (Roland Garros, US
// Open), Slazenger (Wimbledon), no supplier change announced for 2027. No source
// names a qualifying ball at any Slam, so qualifying cards say whose ball it is.

const BALLS: Record<string, string> = {
  'australian-open': 'Dunlop Australian Open',
  'roland-garros': 'Wilson Roland Garros Clay Court',
  wimbledon: 'Slazenger Wimbledon',
  'us-open': 'Wilson US Open Extra Duty',
};

// Seasons after this show the ball with the year it was checked for.
const CHECKED_THROUGH = 2027;

export function slamBall(slug: string, year: number): string | null {
  const match = /^(australian-open|roland-garros|wimbledon|us-open)(-qualifying)?-(melbourne|paris|london|new-york)$/.exec(slug);
  if (!match || year < 2022) return null;
  const notes = [match[2] ? 'main draw ball' : null, year > CHECKED_THROUGH ? String(CHECKED_THROUGH) : null].filter(Boolean);
  return notes.length ? `${BALLS[match[1]]} (${notes.join(', ')})` : BALLS[match[1]];
}
