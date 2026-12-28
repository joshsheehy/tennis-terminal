/**
 * Colors a tournament level wherever it is written out, to match the map dots
 * and the Cuts tab (ATP gold, Challenger purple, ITF grey, Grand Slam rose).
 * The colors themselves are the --lvl-* tokens in globals.css.
 */
export function levelInkClass(level: string): string {
  if (/grand slam/i.test(level)) return 'lvl-ink lvl-ink--gs';
  if (/^\s*atp/i.test(level)) return 'lvl-ink lvl-ink--atp';
  if (/^\s*(challenger|ch\b)/i.test(level)) return 'lvl-ink lvl-ink--ch';
  if (/^\s*(itf|m15|m25)/i.test(level)) return 'lvl-ink';
  return '';
}
