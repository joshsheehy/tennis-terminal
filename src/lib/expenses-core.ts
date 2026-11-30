// Trip expenses: the categories, currencies and money maths shared by the
// server and the browser. Pure (no database) so it can be unit-tested.
// Amounts are whole hundredths (`cents`) everywhere, never floating point.

export const EXPENSE_CATEGORIES = [
  { key: 'flights', label: 'Flights' },
  { key: 'hotel', label: 'Hotel' },
  { key: 'transportation', label: 'Transportation' },
  { key: 'food', label: 'Food' },
  { key: 'stringing', label: 'Stringing' },
  { key: 'equipment', label: 'Equipment' },
  { key: 'misc', label: 'Miscellaneous' },
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]['key'];

// Where the tour goes; amounts are kept in the currency paid, with no
// conversion.
export const CURRENCIES = [
  'USD', 'EUR', 'GBP', 'CHF', 'AUD', 'CAD', 'JPY', 'CNY', 'INR', 'THB', 'TRY', 'MXN',
  'BRL', 'ARS', 'CLP', 'COP', 'PEN', 'UYU', 'DOP', 'KZT', 'UZS', 'GEL', 'MDL', 'RON',
  'RSD', 'PLN', 'CZK', 'HUF', 'SEK', 'NOK', 'DKK', 'NZD', 'ZAR', 'EGP', 'TND', 'MAD',
  'AED', 'QAR', 'SGD', 'HKD', 'KRW', 'TWD', 'VND', 'IDR', 'MYR',
] as const;

export const NOTE_MAX = 120;
const MAX_CENTS = 1_000_000_000; // 10 million of any currency

export type Expense = {
  id: string;
  editionId: string;
  category: ExpenseCategory;
  amountCents: number;
  currency: string;
  note: string | null;
};

// A stored expense plus how to show it in the player's chosen currency (the
// same as paid when they chose "as paid" or no rate was available).
export type Shown = { shownCents: number; shownCurrency: string };
export type ShownExpense = Expense & Shown & { day: string };

/** What a player earned in one event of a tournament (their own share). */
export type PrizeResult = {
  editionId: string;
  event: 'singles' | 'doubles';
  round: string | null; // null when the amount was typed in
  amountCents: number;
  currency: string;
};
export type ShownResult = PrizeResult & Shown & { day: string };

/** Units of each currency per US dollar. */
export type Rates = Record<string, number>;

export const AS_PAID = 'PAID';
export const DEFAULT_DISPLAY = 'USD';

export function isDisplayCurrency(value: unknown): value is string {
  return value === AS_PAID || isCurrency(value);
}

export function convertCents(cents: number, from: string, to: string, rates: Rates | undefined): number | null {
  if (from === to) return cents;
  if (!rates?.[from] || !rates[to]) return null;
  return Math.round((cents / rates[from]) * rates[to]);
}

export function showIn<T extends { amountCents: number; currency: string }>(row: T, display: string, rates: Rates | undefined): T & Shown {
  const converted = display === AS_PAID ? null : convertCents(row.amountCents, row.currency, display, rates);
  return converted === null
    ? { ...row, shownCents: row.amountCents, shownCurrency: row.currency }
    : { ...row, shownCents: converted, shownCurrency: display };
}

export const isConverted = (rows: Array<Shown & { currency: string }>) => rows.some((r) => r.shownCurrency !== r.currency);

/** Totals in the shown currency. */
export function formatShownTotal(rows: Array<Shown & { currency: string }>): string {
  const totals = totalsByCurrency(rows.map((r) => ({ currency: r.shownCurrency, amountCents: r.shownCents })));
  return formatTotals(totals);
}

export function isExpenseCategory(value: unknown): value is ExpenseCategory {
  return EXPENSE_CATEGORIES.some((c) => c.key === value);
}

export function isCurrency(value: unknown): value is string {
  return (CURRENCIES as readonly unknown[]).includes(value);
}

export function categoryLabel(key: string): string {
  return EXPENSE_CATEGORIES.find((c) => c.key === key)?.label ?? 'Miscellaneous';
}

// "12", "12.50", "12,50" (European decimal comma), "1,200", "1.200,50".
// Returns hundredths, or null for anything that isn't a positive amount.
export function parseAmount(input: unknown): number | null {
  const raw = String(input ?? '').replace(/[\s']/g, '');
  if (!/^\d[\d.,]*$|^[.,]\d+$/.test(raw)) return null;
  const last = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
  const after = raw.length - last - 1;
  // The last separator is the decimal point if one or two digits follow it;
  // three digits means it groups thousands.
  const decimal = last >= 0 && after > 0 && after <= 2;
  if (last >= 0 && !decimal && after !== 3) return null;
  const whole = (decimal ? raw.slice(0, last) : raw).replace(/[.,]/g, '');
  const fraction = decimal ? raw.slice(last + 1).padEnd(2, '0') : '00';
  const cents = Number(whole || '0') * 100 + Number(fraction);
  return cents > 0 && cents <= MAX_CENTS ? cents : null;
}

export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    // Whole amounts read cleaner without ".00".
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

export type Money = { currency: string; cents: number };

// One total per currency, biggest first.
export function totalsByCurrency(rows: ReadonlyArray<{ currency: string; amountCents: number }>): Money[] {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.currency, (sums.get(r.currency) ?? 0) + r.amountCents);
  return [...sums].map(([currency, cents]) => ({ currency, cents })).sort((a, b) => b.cents - a.cents);
}

export function formatTotals(totals: Money[]): string {
  return totals.map((t) => formatMoney(t.cents, t.currency)).join(' · ');
}

export type ReportRow = {
  type: 'Expense' | 'Prize money';
  year: number;
  tournament: string;
  startDate: string; // YYYY-MM-DD or ''
  /** Expense category, or the event and round. */
  category: string;
  amountCents: number;
  currency: string;
  note: string | null;
  shownCents: number;
  shownCurrency: string;
};

// A spreadsheet cell. Text that a spreadsheet would run as a formula (a note
// starting "=" and the like) gets a leading apostrophe.
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// One line per purchase or payout, oldest tournament first. The byte-order mark makes
// Excel read accents and symbols correctly.
export function expensesCsv(rows: ReportRow[]): string {
  const sorted = [...rows].sort(
    (a, b) => a.startDate.localeCompare(b.startDate) || a.tournament.localeCompare(b.tournament)
  );
  // The converted columns only when something actually was converted.
  const converted = rows.some((r) => r.shownCurrency !== r.currency);
  const lines = [
    ['Season', 'Tournament', 'Week of', 'Type', 'Category', 'Amount', 'Currency', ...(converted ? ['Converted amount', 'Converted currency'] : []), 'Note'],
    ...sorted.map((r) => [
      String(r.year),
      r.tournament,
      r.startDate,
      r.type,
      r.category,
      (r.amountCents / 100).toFixed(2),
      r.currency,
      ...(converted ? [(r.shownCents / 100).toFixed(2), r.shownCurrency] : []),
      r.note ?? '',
    ]),
  ];
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Prize money minus expenses, per shown currency; losses come out negative. */
export function formatNet(
  prizes: Array<Shown & { currency: string }>,
  expenses: Array<Shown & { currency: string }>
): string {
  const signed = [
    ...prizes.map((r) => ({ currency: r.shownCurrency, amountCents: r.shownCents })),
    ...expenses.map((r) => ({ currency: r.shownCurrency, amountCents: -r.shownCents })),
  ];
  return formatTotals(totalsByCurrency(signed));
}

// The season a report covers: the one asked for, else the newest with anything
// logged (`years`, newest first), else this year.
export function resolveSeason(asked: unknown, years: number[], today: string): number {
  return /^\d{4}$/.test(String(asked)) ? Number(asked) : (years[0] ?? Number(today.slice(0, 4)));
}
