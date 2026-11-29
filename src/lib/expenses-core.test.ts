import { describe, expect, it } from 'vitest';
import {
  EXPENSE_CATEGORIES,
  expensesCsv,
  formatMoney,
  formatTotals,
  isCurrency,
  isExpenseCategory,
  parseAmount,
  totalsByCurrency,
} from './expenses-core';

describe('parseAmount', () => {
  it.each([
    ['45', 4500],
    ['45.5', 4550],
    ['45.50', 4550],
    ['45,50', 4550],
    ['1,200', 120000],
    ['1.200', 120000],
    ['1,200.75', 120075],
    ['1.200,75', 120075],
    [' 3 000 ', 300000],
    ['.5', 50],
    ['0.1', 10],
  ])('"%s" is %d hundredths', (input, cents) => {
    expect(parseAmount(input)).toBe(cents);
  });

  it.each(['', '0', '-5', 'abc', '$20', '12.', '1.2345', '99999999999', null, undefined])('rejects %s', (input) => {
    expect(parseAmount(input)).toBeNull();
  });
});

describe('money', () => {
  it('drops .00 but keeps real hundredths', () => {
    expect(formatMoney(4500, 'USD')).toBe('$45');
    expect(formatMoney(4550, 'USD')).toBe('$45.50');
    expect(formatMoney(120000, 'EUR')).toBe('€1,200');
  });

  it('totals each currency separately, biggest first, with no conversion', () => {
    const totals = totalsByCurrency([
      { currency: 'EUR', amountCents: 1000 },
      { currency: 'USD', amountCents: 5000 },
      { currency: 'EUR', amountCents: 250 },
    ]);
    expect(totals).toEqual([
      { currency: 'USD', cents: 5000 },
      { currency: 'EUR', cents: 1250 },
    ]);
    expect(formatTotals(totals)).toBe('$50 · €12.50');
  });
});

describe('categories', () => {
  it('has the seven Josh asked for, in order', () => {
    expect(EXPENSE_CATEGORIES.map((c) => c.label)).toEqual([
      'Flights', 'Hotel', 'Transportation', 'Food', 'Stringing', 'Equipment', 'Miscellaneous',
    ]);
  });
  it('accepts only known categories and currencies', () => {
    expect(isExpenseCategory('stringing')).toBe(true);
    expect(isExpenseCategory('prize')).toBe(false);
    expect(isCurrency('MDL')).toBe(true);
    expect(isCurrency('XXX')).toBe(false);
  });
});

describe('expensesCsv', () => {
  const row = (over: object) => ({
    year: 2026, tournament: 'Brest', startDate: '2026-10-19', category: 'food',
    amountCents: 1850, currency: 'EUR', note: null, ...over,
  });

  it('writes one line per purchase, oldest week first, quoting where needed', () => {
    const csv = expensesCsv([
      row({ tournament: 'Ankara', startDate: '2026-11-23', note: 'Dinner, two "specials"' }),
      row({ category: 'transportation', amountCents: 2500 }),
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Season,Tournament,Week of,Category,Amount,Currency,Note',
      '2026,Brest,2026-10-19,Transportation,25.00,EUR,',
      '2026,Ankara,2026-11-23,Food,18.50,EUR,"Dinner, two ""specials"""',
      '',
    ]);
  });

  it('stops a note being run as a spreadsheet formula', () => {
    expect(expensesCsv([row({ note: '=HYPERLINK("x")' })])).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
