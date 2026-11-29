import { pool } from './db';
import { CURRENCIES, type Rates } from './expenses-core';

// Daily exchange rates for converting expense totals, from the free,
// public-domain fawazahmed0/exchange-api (all currencies, with history). Each
// day is fetched once and kept in fx_rates, so a past total never changes.
// Only our server calls it; no user data is sent.

let ensured: Promise<unknown> | null = null;

function ensureRatesTable() {
  ensured ??= pool
    .query(`create table if not exists fx_rates (day date primary key, rates jsonb not null);`)
    .catch((error) => {
      ensured = null;
      throw error;
    });
  return ensured;
}

const urls = (day: string) => [
  `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${day}/v1/currencies/usd.json`,
  `https://${day}.currency-api.pages.dev/v1/currencies/usd.json`,
];

// Units of each currency per US dollar, keeping only the ones we offer.
async function fetchRates(day: string): Promise<Rates | null> {
  for (const url of urls(day)) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
      if (!response.ok) continue;
      const usd = ((await response.json()) as { usd?: Record<string, number> }).usd;
      if (!usd) continue;
      const rates: Rates = {};
      for (const code of CURRENCIES) {
        const value = code === 'USD' ? 1 : usd[code.toLowerCase()];
        if (value > 0) rates[code] = value;
      }
      return rates;
    } catch {
      // try the mirror
    }
  }
  return null;
}

// Rates for each day asked for. A day that isn't published yet (today, early
// on) borrows the latest rates without storing them. A day with nothing
// available is left out.
export async function ratesForDays(days: string[]): Promise<Map<string, Rates>> {
  const wanted = [...new Set(days)];
  const found = new Map<string, Rates>();
  if (!wanted.length) return found;
  await ensureRatesTable();
  const stored = await pool.query<{ day: string; rates: Rates }>(
    `select to_char(day, 'YYYY-MM-DD') as day, rates from fx_rates where day = any($1::date[])`,
    [wanted]
  );
  for (const row of stored.rows) found.set(row.day, row.rates);

  let latest: Promise<Rates | null> | null = null;
  await Promise.all(
    wanted
      .filter((day) => !found.has(day))
      .map(async (day) => {
        const rates = await fetchRates(day);
        if (rates) {
          found.set(day, rates);
          await pool.query(`insert into fx_rates (day, rates) values ($1, $2) on conflict (day) do nothing`, [day, rates]);
          return;
        }
        latest ??= fetchRates('latest');
        const fallback = await latest;
        if (fallback) found.set(day, fallback);
      })
  );
  return found;
}
