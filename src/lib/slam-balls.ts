// The Slams have no ProTennisLive detail sheet, so their ball is kept here (main
// draw, men). Researched 2026-12-30: Dunlop (AO), Wilson (Roland Garros, US
// Open), Slazenger (Wimbledon), no supplier change announced for 2027. No source
// names a separate qualifying ball, so qualifying is taken to use the same one.

const BALLS: Record<string, string> = {
  'australian-open': 'Dunlop Australian Open',
  'roland-garros': 'Wilson Roland Garros Clay Court',
  wimbledon: 'Slazenger Wimbledon',
  'us-open': 'Wilson US Open Extra Duty',
};

// Seasons after this show the ball with the year it was checked for.
const CHECKED_THROUGH = 2027;

export function slamBall(slug: string, year: number): string | null {
  const match = /^(australian-open|roland-garros|wimbledon|us-open)(?:-qualifying)?-(melbourne|paris|london|new-york)$/.exec(slug);
  if (!match || year < 2022) return null;
  return year > CHECKED_THROUGH ? `${BALLS[match[1]]} (${CHECKED_THROUGH})` : BALLS[match[1]];
}
