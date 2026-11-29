import { describe, expect, it } from 'vitest';
import { parsePrizeTable, prizeShare, roundLabel } from './prize-table';

// Only the prize-table lines of real 2026 sheets, as pdf-row-text produces
// them (full sheets carry staff phone numbers and emails, so none is kept).
const sheet = (money: string, tax: string, singles: string, doubles: string) =>
  [
    'PIF ATP RANKING POINTS AND PRIZE MONEY BREAKDOWN',
    money,
    tax,
    'Winner\tFinalist\tSemi-Finalist\tQuarter-F\tR/16\tR32\tQ\tQ2',
    'Ranking Points\t50\t25\t14\t8\t4\t-\t3\t1',
    singles,
    'Ranking Points\t50\t30\t17\t9\t-\t-\t-\t-',
    doubles,
    'HOTEL ACCOMMODATION',
  ].join('\n');

const CHISINAU = sheet(
  'PRIZE MONEY: Euros\tpaid through the ATP',
  'Tax Withheld: 12% for non-residents and 21% for residents',
  'Singles PM\t€ 8,550\t€ 4,960\t€ 2,830\t€ 1,620\t€ 910\t€ 570\t€ 305\t€ 175',
  'Doubles PM\t€ 2,680\t€ 1,560\t€ 940\t€ 550\t€ 300\t-\t-\t-'
);
const ANKARA = sheet(
  'PRIZE MONEY: U.S. Dollars\tpaid through the ATP',
  'Tax Withheld: 20%',
  'Singles PM\t9,500\t5,500\t3,145\t1,800\t1,010\t630\t335\t195',
  'Doubles PM\t2,980\t1,740\t1,040\t620\t340\t-\t-\t-'
);

describe('parsePrizeTable', () => {
  it('reads a euro sheet', () => {
    const table = parsePrizeTable(CHISINAU)!;
    expect(table.currency).toBe('EUR');
    expect(table.tax).toBe('12% for non-residents and 21% for residents');
    expect(table.singles).toEqual([
      { round: 'W', cents: 855000 }, { round: 'F', cents: 496000 }, { round: 'SF', cents: 283000 },
      { round: 'QF', cents: 162000 }, { round: 'R16', cents: 91000 }, { round: 'R32', cents: 57000 },
      { round: 'Q2', cents: 30500 }, { round: 'Q1', cents: 17500 },
    ]);
    expect(table.doubles.map((r) => r.round)).toEqual(['W', 'F', 'SF', 'QF', 'R16']);
  });

  it('takes the currency from the header when amounts have no symbol', () => {
    const table = parsePrizeTable(ANKARA)!;
    expect(table.currency).toBe('USD');
    expect(table.singles[0]).toEqual({ round: 'W', cents: 950000 });
    expect(table.tax).toBe('20%');
  });

  it('gives null for other layouts rather than guessing', () => {
    expect(parsePrizeTable('POINTS & PRIZE MONEY\nPRIZE MONEY: EUROS paid through the ATP.\nRanking\tPrize')).toBeNull();
    expect(parsePrizeTable('Tournament Information Not Yet Available')).toBeNull();
    expect(parsePrizeTable(CHISINAU.replace('Euros', 'Local currency'))).toBeNull();
  });
});

describe('prizeShare', () => {
  const table = parsePrizeTable(CHISINAU)!;
  it('gives all of a singles payout and half of a doubles one', () => {
    expect(prizeShare(table, 'singles', 'R16')).toBe(91000);
    expect(prizeShare(table, 'doubles', 'W')).toBe(134000);
    expect(prizeShare(table, 'doubles', 'R32')).toBeNull();
    expect(prizeShare(table, 'singles', 'nope')).toBeNull();
  });
  it('names rounds the way players say them', () => {
    expect([roundLabel('W'), roundLabel('QF'), roundLabel('Q2')]).toEqual(['Winner', 'Quarter-final', 'Q2']);
  });
  it('pays more for a later exit, qualifying included', () => {
    expect(prizeShare(table, 'singles', 'Q1')).toBeLessThan(prizeShare(table, 'singles', 'Q2')!);
    expect(prizeShare(table, 'singles', 'Q2')).toBeLessThan(prizeShare(table, 'singles', 'R32')!);
  });
});
