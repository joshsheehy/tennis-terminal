import { describe, expect, it } from 'vitest';
import {
  EXPENSE_CATEGORIES,
  convertCents,
  expensesCsv,
  formatNet,
  formatShownTotal,
  showIn,
  formatMoney,
  formatTotals,
  isCurrency,
  isExpenseCategory,
  parseAmount,
  resolveSeason,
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
    type: 'Expense' as const, year: 2026, tournament: 'Brest', startDate: '2026-10-19', category: 'Food',
    amountCents: 1850, currency: 'EUR', note: null, shownCents: 2023, shownCurrency: 'USD', ...over,
  });

  it('writes one line per purchase, oldest week first, quoting where needed', () => {
    const csv = expensesCsv([
      row({ tournament: 'Ankara', startDate: '2026-11-23', note: 'Dinner, two "specials"' }),
      row({ category: 'Transportation', amountCents: 2500 }),
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Season,Tournament,Week of,Type,Category,Amount,Currency,Converted amount,Converted currency,Note',
      '2026,Brest,2026-10-19,Expense,Transportation,25.00,EUR,20.23,USD,',
      '2026,Ankara,2026-11-23,Expense,Food,18.50,EUR,20.23,USD,"Dinner, two ""specials"""',
      '',
    ]);
  });

  it('stops a note being run as a spreadsheet formula', () => {
    expect(expensesCsv([row({ note: '=HYPERLINK("x")' })])).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('display currency', () => {
  const rates = { USD: 1, EUR: 0.8, TRY: 40 };
  const paid = (currency: string, amountCents: number) => ({
    id: currency, editionId: 'e', category: 'food' as const, amountCents, currency, note: null, day: '2026-11-24',
  });

  it('converts through the dollar rates of that day', () => {
    expect(convertCents(8000, 'EUR', 'USD', rates)).toBe(10000);
    expect(convertCents(4000, 'TRY', 'EUR', rates)).toBe(80);
    expect(convertCents(500, 'EUR', 'EUR', undefined)).toBe(500);
    expect(convertCents(500, 'EUR', 'USD', undefined)).toBeNull();
  });

  it('adds up in the chosen currency', () => {
    const rows = [showIn(paid('EUR', 8000), 'USD', rates), showIn(paid('USD', 500), 'USD', rates)];
    expect(formatShownTotal(rows)).toBe('$105');
  });

  it('leaves amounts as paid when asked, or when a rate is missing', () => {
    expect(formatShownTotal([showIn(paid('EUR', 8000), 'PAID', rates), showIn(paid('USD', 500), 'PAID', rates)])).toBe('€80 · $5');
    expect(formatShownTotal([showIn(paid('EUR', 8000), 'USD', undefined)])).toBe('€80');
  });
});

it('leaves the converted columns out of a spreadsheet with nothing converted', () => {
  const csv = expensesCsv([{
    type: 'Prize money', year: 2026, tournament: 'Brest', startDate: '2026-10-19', category: 'Singles · Winner',
    amountCents: 1850, currency: 'EUR', note: null, shownCents: 1850, shownCurrency: 'EUR',
  }]);
  expect(csv).toContain('Amount,Currency,Note');
  expect(csv).toContain('Prize money,Singles · Winner,18.50,EUR,\r\n');
});

describe('formatNet', () => {
  const m = (currency: string, shownCents: number, shownCurrency = currency) => ({ currency, shownCents, shownCurrency });
  it('takes expenses from prize money, going negative on a losing week', () => {
    expect(formatNet([m('USD', 91000)], [m('USD', 62000)])).toBe('$290');
    expect(formatNet([m('USD', 31000)], [m('USD', 62000)])).toBe('-$310');
    expect(formatNet([m('EUR', 91000, 'USD')], [m('USD', 11000)])).toBe('$800');
  });
  it('keeps currencies apart when nothing is converted', () => {
    expect(formatNet([m('EUR', 91000)], [m('USD', 21240)])).toBe('€910 · -$212.40');
  });
});

describe('resolveSeason', () => {
  it('takes the season asked for, else the newest logged, else this year', () => {
    expect(resolveSeason('2025', [2026, 2025], '2026-11-30')).toBe(2025);
    expect(resolveSeason(undefined, [2025, 2024], '2026-11-30')).toBe(2025);
    expect(resolveSeason('3m', [], '2026-11-30')).toBe(2026);
  });
});
