// Which stretch of time an expense report covers. Costs and prize money are
// placed by their tournament week. Pure, shared by the page and the email.

export type Period = {
  /** "2025", "3m" or "custom" — what the picker shows. */
  key: string;
  from: string; // YYYY-MM-DD, inclusive
  to: string;
  label: string; // "2026 season", "Last 3 months", "Sep 1 – Nov 29, 2026"
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366 * 3;

const isDay = (v: unknown): v is string => typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const days = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
const fmt = (d: string, year: boolean) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

const season = (year: number): Period => ({ key: String(year), from: `${year}-01-01`, to: `${year}-12-31`, label: `${year} season` });

// `years` are the seasons that have anything logged, newest first. Anything
// unusable falls back to the latest of them.
export function resolvePeriod(
  input: { period?: unknown; from?: unknown; to?: unknown },
  years: number[],
  today: string
): Period {
  const fallback = season(years[0] ?? Number(today.slice(0, 4)));
  const key = String(input.period ?? '');
  if (/^\d{4}$/.test(key)) return season(Number(key));
  if (key === '3m') {
    const start = new Date(`${today}T00:00:00Z`);
    start.setUTCMonth(start.getUTCMonth() - 3);
    return { key: '3m', from: start.toISOString().slice(0, 10), to: today, label: 'Last 3 months' };
  }
  if (key === 'custom' && isDay(input.from) && isDay(input.to)) {
    const [from, to] = input.from <= input.to ? [input.from, input.to] : [input.to, input.from];
    if (days(from, to) <= MAX_DAYS) {
      return { key: 'custom', from, to, label: `${fmt(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmt(to, true)}` };
    }
  }
  return fallback;
}

export const inPeriod = (day: string, period: Period) => day >= period.from && day <= period.to;

/** For the spreadsheet's file name. */
export const periodSlug = (period: Period) => (period.key === 'custom' || period.key === '3m' ? `${period.from}-to-${period.to}` : period.key);
