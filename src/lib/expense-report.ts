import { getEditionsWithCutoffsByIds } from './db';
import { listExpenses } from './expenses';
import {
  EXPENSE_CATEGORIES,
  categoryLabel,
  expensesCsv,
  formatNet,
  formatShownTotal,
  isConverted,
  type ReportRow,
} from './expenses-core';
import { roundLabel } from './prize-table';
import { inPeriod, periodSlug, resolvePeriod, type Period } from './report-period';
import { listResults } from './trip-results';

type PeriodInput = { period?: unknown; from?: unknown; to?: unknown };

// An account's costs and prize money for a period, with the tournament each
// belongs to. A season goes by the tournament's season; dates go by its start.
// Used by the report page and its email.
export async function loadSeason(userId: string, input: PeriodInput) {
  const [expenses, results] = await Promise.all([listExpenses(userId), listResults(userId)]);
  const editions = await getEditionsWithCutoffsByIds([...new Set([...expenses, ...results].map((x) => x.editionId))]);
  const tournaments = new Map(
    editions.map(({ edition: e }) => [
      e.edition_id,
      {
        name: e.name.replace(/,\s*[A-Z]{2}$/, ''),
        year: e.year,
        start: e.start_date ? new Date(e.start_date).toISOString().slice(0, 10) : '',
      },
    ])
  );
  const years = [...new Set([...tournaments.values()].map((t) => t.year))].sort((a, b) => b - a);
  const period: Period = resolvePeriod(input, years, new Date().toISOString().slice(0, 10));
  const within = <T extends { editionId: string }>(rows: T[]) =>
    rows.filter((row) => {
      const t = tournaments.get(row.editionId);
      if (!t) return false;
      return /^\d{4}$/.test(period.key) ? t.year === Number(period.key) : inPeriod(t.start, period);
    });
  return { period, years, tournaments, expenses: within(expenses), results: within(results), logged: expenses.length + results.length };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// The report email: totals in the message, every purchase and payout in an
// attached spreadsheet. Null when the period has nothing in it.
export async function expenseReportEmail(userId: string, input: PeriodInput) {
  const { period, tournaments, expenses, results } = await loadSeason(userId, input);
  if (!expenses.length && !results.length) return null;

  const base = (x: { editionId: string; amountCents: number; currency: string; shownCents: number; shownCurrency: string }) => {
    const t = tournaments.get(x.editionId)!;
    return {
      year: t.year, tournament: t.name, startDate: t.start,
      amountCents: x.amountCents, currency: x.currency, shownCents: x.shownCents, shownCurrency: x.shownCurrency,
    };
  };
  const rows: ReportRow[] = [
    ...expenses.map((x) => ({ ...base(x), type: 'Expense' as const, category: categoryLabel(x.category), note: x.note })),
    ...results.map((r) => ({
      ...base(r),
      type: 'Prize money' as const,
      category: `${r.event === 'singles' ? 'Singles' : 'Doubles'}${r.round ? ` · ${roundLabel(r.round)}` : ''}`,
      note: null,
    })),
  ];

  const spentAt = (id: string) => expenses.filter((x) => x.editionId === id);
  const earnedAt = (id: string) => results.filter((r) => r.editionId === id);
  const ids = [...new Set([...expenses, ...results].map((x) => x.editionId))].sort((a, b) =>
    tournaments.get(a)!.start.localeCompare(tournaments.get(b)!.start)
  );
  const money = results.length
    ? [['Prize money', formatShownTotal(results)], ['Expenses', formatShownTotal(expenses) || '—'], ['Net', formatNet(results, expenses)]]
    : [['Expenses', formatShownTotal(expenses)]];
  const categories = EXPENSE_CATEGORIES.flatMap((c) => {
    const inCategory = expenses.filter((x) => x.category === c.key);
    return inCategory.length ? [[c.label, formatShownTotal(inCategory)]] : [];
  });
  const byTournament = results.length ? 'Net by tournament' : 'By tournament';
  const perTournament = ids.map((id) => [
    tournaments.get(id)!.name,
    results.length ? formatNet(earnedAt(id), spentAt(id)) : formatShownTotal(spentAt(id)),
  ]);

  const table = (title: string, lines: string[][]) =>
    lines.length
      ? `<h3 style="margin:20px 0 6px">${title}</h3><table style="border-collapse:collapse">${lines
          .map(([label, value]) => `<tr><td style="padding:3px 24px 3px 0">${esc(label)}</td><td style="padding:3px 0;text-align:right"><strong>${esc(value)}</strong></td></tr>`)
          .join('')}</table>`
      : '';
  const converted = isConverted([...expenses, ...results]);

  return {
    subject: `Your TennisCuts expense report: ${period.label}`,
    html: `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#151412">
<h2 style="margin:0 0 4px">${esc(period.label)}</h2>
${table('Totals', money)}${table('Expenses by category', categories)}${table(byTournament, perTournament)}
<p style="margin-top:20px;color:#6b665e;font-size:13px">Every item is in the attached spreadsheet${converted ? ', with both the original and converted amounts. Conversions use the rate for each tournament week' : ''}.${results.length ? ' Prize money is before tax.' : ''}</p></div>`,
    text: [period.label, '', ...money.map((l) => l.join(': ')), '', 'Expenses by category', ...categories.map((l) => l.join(': ')), '', byTournament, ...perTournament.map((l) => l.join(': '))].join('\n'),
    attachments: [{ filename: `tenniscuts-expenses-${periodSlug(period)}.csv`, content: Buffer.from(expensesCsv(rows), 'utf8').toString('base64') }],
  };
}
