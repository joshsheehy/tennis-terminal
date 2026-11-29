import { getEditionsWithCutoffsByIds } from './db';
import { listExpenses } from './expenses';
import {
  EXPENSE_CATEGORIES,
  expensesCsv,
  formatShownTotal,
  isConverted,
  type ReportRow,
  type ShownExpense,
} from './expenses-core';

// The season report email: totals in the message, every purchase in an
// attached spreadsheet. Null when nothing was logged that season.

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const isoDay = (d: string | Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');

export async function expenseReportEmail(userId: string, year: number) {
  const expenses = await listExpenses(userId);
  const editions = await getEditionsWithCutoffsByIds([...new Set(expenses.map((x) => x.editionId))]);
  const byId = new Map(editions.map(({ edition }) => [edition.edition_id, edition]));

  const rows: Array<ReportRow & ShownExpense> = expenses.flatMap((x) => {
    const edition = byId.get(x.editionId);
    if (!edition || edition.year !== year) return [];
    return [{ ...x, year, tournament: edition.name.replace(/,\s*[A-Z]{2}$/, ''), startDate: isoDay(edition.start_date) }];
  });
  if (!rows.length) return null;

  const total = formatShownTotal(rows);
  const categories = EXPENSE_CATEGORIES.flatMap((c) => {
    const inCategory = rows.filter((r) => r.category === c.key);
    return inCategory.length ? [[c.label, formatShownTotal(inCategory)]] : [];
  });
  const names = [...new Set([...rows].sort((a, b) => a.startDate.localeCompare(b.startDate)).map((r) => r.tournament))];
  const tournaments = names.map((n) => [n, formatShownTotal(rows.filter((r) => r.tournament === n))]);

  const table = (title: string, lines: string[][]) =>
    `<h3 style="margin:20px 0 6px">${title}</h3><table style="border-collapse:collapse">${lines
      .map(([label, value]) => `<tr><td style="padding:3px 24px 3px 0">${esc(label)}</td><td style="padding:3px 0;text-align:right"><strong>${esc(value)}</strong></td></tr>`)
      .join('')}</table>`;

  return {
    subject: `Your ${year} TennisCuts expense report`,
    html: `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#151412">
<h2 style="margin:0 0 4px">${year} expenses</h2><p style="font-size:22px;margin:0"><strong>${esc(total)}</strong></p>
${table('By category', categories)}${table('By tournament', tournaments)}
<p style="margin-top:20px;color:#6b665e;font-size:13px">Every purchase is in the attached spreadsheet, with the amount paid${isConverted(rows) ? ' and the converted amount. Conversions use the rate on the day each cost was logged' : ''}.</p></div>`,
    text: [`${year} expenses: ${total}`, '', 'By category', ...categories.map((l) => l.join(': ')), '', 'By tournament', ...tournaments.map((l) => l.join(': '))].join('\n'),
    attachments: [{ filename: `tenniscuts-expenses-${year}.csv`, content: Buffer.from(expensesCsv(rows), 'utf8').toString('base64') }],
  };
}
