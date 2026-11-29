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
  year: number;
  tournament: string;
  startDate: string; // YYYY-MM-DD or ''
  category: string;
  amountCents: number;
  currency: string;
  note: string | null;
};

// A spreadsheet cell. Text that a spreadsheet would run as a formula (a note
// starting "=" and the like) gets a leading apostrophe.
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// One line per purchase, oldest tournament first. The byte-order mark makes
// Excel read accents and symbols correctly.
export function expensesCsv(rows: ReportRow[]): string {
  const sorted = [...rows].sort(
    (a, b) => a.startDate.localeCompare(b.startDate) || a.tournament.localeCompare(b.tournament)
  );
  const lines = [
    ['Season', 'Tournament', 'Week of', 'Category', 'Amount', 'Currency', 'Note'],
    ...sorted.map((r) => [
      String(r.year),
      r.tournament,
      r.startDate,
      categoryLabel(r.category),
      (r.amountCents / 100).toFixed(2),
      r.currency,
      r.note ?? '',
    ]),
  ];
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
