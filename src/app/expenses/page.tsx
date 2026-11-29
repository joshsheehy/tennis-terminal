import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import EmailReportButton from '@/components/EmailReportButton';
import { currentUserFromCookies } from '@/lib/auth-request';
import { getEditionsWithCutoffsByIds } from '@/lib/db';
import { listExpenses } from '@/lib/expenses';
import { EXPENSE_CATEGORIES, formatTotals, totalsByCurrency, type Expense } from '@/lib/expenses-core';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Expenses', robots: { index: false } };

// The season report: for each year, totals by category and by tournament.
export default async function ExpensesPage() {
  const user = await currentUserFromCookies();
  if (!user) redirect('/login?next=/expenses');

  const expenses = await listExpenses(user.id);
  const editions = await getEditionsWithCutoffsByIds([...new Set(expenses.map((x) => x.editionId))]);
  const byId = new Map(editions.map(({ edition }) => [edition.edition_id, edition]));
  const years = [...new Set(editions.map(({ edition }) => edition.year))].sort((a, b) => b - a);
  const startOf = (id: string) => {
    const d = byId.get(id)?.start_date;
    return d ? new Date(d).getTime() : 0;
  };

  return (
    <main className="page page--slim">
      <a href="/account" className="back-link">← Back to Saved</a>
      <h1 className="page-title" style={{ margin: '8px 0 16px' }}>Expenses</h1>

      {years.length === 0 && (
        <p className="saved__empty">
          Nothing logged yet. On <a href="/account">Saved</a>, tap the expenses line under a tournament to add
          flights, hotel, food and more.
        </p>
      )}

      {years.map((year) => {
        const rows = expenses.filter((x) => byId.get(x.editionId)?.year === year);
        const perEdition = new Map<string, Expense[]>();
        for (const x of rows) perEdition.set(x.editionId, [...(perEdition.get(x.editionId) ?? []), x]);
        const tournaments = [...perEdition].sort(([a], [b]) => startOf(b) - startOf(a));
        return (
          <section key={year} className="exp-season">
            <div className="exp-total">
              <span className="exp-total__label">
                {year} season · {tournaments.length} tournament{tournaments.length === 1 ? '' : 's'}
              </span>
              <span className="exp-total__value">{formatTotals(totalsByCurrency(rows))}</span>
            </div>

            <EmailReportButton year={year} email={user.email} />

            <h2 className="exp-group__head"><span>By category</span></h2>
            <ul className="saved-list">
              {EXPENSE_CATEGORIES.map((c) => {
                const inCategory = rows.filter((x) => x.category === c.key);
                return inCategory.length ? (
                  <li key={c.key} className="exp-item">
                    <span className="exp-item__note">{c.label}</span>
                    <span className="exp-item__amount">{formatTotals(totalsByCurrency(inCategory))}</span>
                  </li>
                ) : null;
              })}
            </ul>

            <h2 className="exp-group__head"><span>By tournament</span></h2>
            <ul className="saved-list">
              {tournaments.map(([id, list]) => (
                <li key={id}>
                  <a href={`/expenses/${id}`} className="exp-item exp-item--link">
                    <span className="exp-item__note">{byId.get(id)!.name.replace(/,\s*[A-Z]{2}$/, '')}</span>
                    <span className="exp-item__amount">{formatTotals(totalsByCurrency(list))}</span>
                    <span aria-hidden="true">›</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </main>
  );
}
