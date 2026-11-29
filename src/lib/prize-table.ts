// The "PIF ATP ranking points and prize money breakdown" table on a Challenger
// detail sheet, read from the site's own tab-joined row text (the
// detail_sheet_snapshots archive; see pdf-row-text.ts). Other layouts (ATP
// Tour sheets, no ITF sheets at all) give null and the player types the amount.

export type PrizeEvent = 'singles' | 'doubles';

// The sheet's column headings, in order, with how we name them. Its two
// qualifying columns are misleading: "Q" pays the loser of the final
// qualifying round (Q2) and "Q2" the loser of the first (Q1). Checked against
// a Challenger 50's total: 6 Q2 losers and 12 Q1 losers make it add up.
export const ROUNDS = [
  { key: 'W', heading: 'winner', label: 'Winner' },
  { key: 'F', heading: 'finalist', label: 'Finalist' },
  { key: 'SF', heading: 'semi-finalist', label: 'Semi-final' },
  { key: 'QF', heading: 'quarter-f', label: 'Quarter-final' },
  { key: 'R16', heading: 'r/16', label: 'Round of 16' },
  { key: 'R32', heading: 'r32', label: 'Round of 32' },
  { key: 'Q2', heading: 'q', label: 'Q2' },
  { key: 'Q1', heading: 'q2', label: 'Q1' },
] as const;

export const roundLabel = (key: string) => ROUNDS.find((r) => r.key === key)?.label ?? key;

export type PrizeRow = { round: string; cents: number };

export type PrizeTable = {
  currency: 'EUR' | 'USD';
  /** The sheet's own wording, e.g. "19% (35% for …)". Shown, never applied. */
  tax: string | null;
  singles: PrizeRow[];
  /** Per team, as the sheet lists it. */
  doubles: PrizeRow[];
};

const cells = (line: string) => line.split('\t').map((c) => c.trim()).filter(Boolean);

function payouts(headings: string[], values: string[]): PrizeRow[] {
  return headings.flatMap((heading, i) => {
    const round = ROUNDS.find((r) => r.heading === heading.toLowerCase());
    const digits = (values[i] ?? '').replace(/[€$\s,]/g, '');
    // "-" is a round that doesn't pay (or doesn't exist).
    return round && /^\d+$/.test(digits) ? [{ round: round.key, cents: Number(digits) * 100 }] : [];
  });
}

export function parsePrizeTable(rowText: string): PrizeTable | null {
  const lines = rowText.split('\n');
  const header = lines.findIndex((l) => /^Winner\tFinalist\b/i.test(l.trim()));
  if (header < 0) return null;
  const around = lines.slice(Math.max(0, header - 4), header + 8);

  const money = around.find((l) => /^PRIZE MONEY:/i.test(l.trim())) ?? '';
  const currency = /euro/i.test(money) ? 'EUR' : /dollar/i.test(money) ? 'USD' : null;
  if (!currency) return null;

  const headings = cells(lines[header]);
  const row = (name: string) => {
    const line = around.find((l) => l.trim().toLowerCase().startsWith(name));
    return line ? payouts(headings, cells(line).slice(1)) : [];
  };
  const singles = row('singles pm');
  if (!singles.length) return null;

  const tax = around.find((l) => /^Tax Withheld:/i.test(l.trim()));
  return {
    currency,
    tax: tax ? tax.replace(/^\s*Tax Withheld:\s*/i, '').replace(/\t/g, ' ').trim() || null : null,
    singles,
    doubles: row('doubles pm'),
  };
}

// A player's own money for a round: doubles pays the team, so half each.
export function prizeShare(table: PrizeTable, event: PrizeEvent, round: string): number | null {
  const row = table[event].find((r) => r.round === round);
  if (!row) return null;
  return event === 'doubles' ? Math.round(row.cents / 2) : row.cents;
}
