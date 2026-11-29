import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import CurrencySelect from '@/components/CurrencySelect';
import EmailReportButton from '@/components/EmailReportButton';
import PeriodSelect from '@/components/PeriodSelect';
import { currentUserFromCookies } from '@/lib/auth-request';
import { loadSeason } from '@/lib/expense-report';
import { getDisplayCurrency } from '@/lib/expenses';
import { EXPENSE_CATEGORIES, formatNet, formatShownTotal, isConverted } from '@/lib/expenses-core';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Expenses', robots: { index: false } };

// The report for a chosen period: prize money, expenses and net, then totals
// by category and by tournament.
export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ period?: string; from?: string; to?: string }> }) {
  const user = await currentUserFromCookies();
  if (!user) redirect('/login?next=/expenses');

  const [season, display] = await Promise.all([loadSeason(user.id, await searchParams), getDisplayCurrency(user.id)]);
  const { period, years, tournaments, expenses, results, logged } = season;
  const ids = [...new Set([...expenses, ...results].map((x) => x.editionId))].sort((a, b) =>
    tournaments.get(b)!.start.localeCompare(tournaments.get(a)!.start)
  );

  return (
    <main className="page page--slim">
      <a href="/account" className="back-link">← Back to Saved</a>
      <h1 className="page-title" style={{ margin: '8px 0 10px' }}>Expenses</h1>

      {logged === 0 ? (
        <p className="saved__empty">
          Nothing logged yet. On <a href="/account">Saved</a>, tap <strong>+ $</strong> beside a tournament to add
          flights, hotel, food, prize money and more.
        </p>
      ) : (
        <>
          <div className="exp-controls">
            <PeriodSelect period={period} years={years} />
            <CurrencySelect value={display} />
          </div>

          <p className="exp-total__label exp-heading">
            {period.label} · {ids.length} tournament{ids.length === 1 ? '' : 's'}
          </p>
          {ids.length === 0 ? (
            <p className="saved__empty">Nothing logged in this period.</p>
          ) : (
            <>
              <dl className="exp-stats">
                {results.length > 0 && (
                  <div>
                    <dt>Prize money</dt>
                    <dd>{formatShownTotal(results)}</dd>
                  </div>
                )}
                <div>
                  <dt>Expenses</dt>
                  <dd>{formatShownTotal(expenses) || '—'}</dd>
                </div>
                {results.length > 0 && (
                  <div>
                    <dt>Net</dt>
                    <dd>{formatNet(results, expenses)}</dd>
                  </div>
                )}
              </dl>

              <EmailReportButton key={`${period.from}${period.to}`} period={period} email={user.email} />

              {expenses.length > 0 && (
                <>
                  <h2 className="exp-group__head"><span>Expenses by category</span></h2>
                  <ul className="saved-list">
                    {EXPENSE_CATEGORIES.map((c) => {
                      const inCategory = expenses.filter((x) => x.category === c.key);
                      return inCategory.length ? (
                        <li key={c.key} className="exp-item">
                          <span className="exp-item__note">{c.label}</span>
                          <span className="exp-item__amount">{formatShownTotal(inCategory)}</span>
                        </li>
                      ) : null;
                    })}
                  </ul>
                </>
              )}

              <h2 className="exp-group__head">
                <span>By tournament</span>
                {results.length > 0 && <span>Net</span>}
              </h2>
              <ul className="saved-list">
                {ids.map((id) => {
                  const spent = expenses.filter((x) => x.editionId === id);
                  const earned = results.filter((r) => r.editionId === id);
                  return (
                    <li key={id}>
                      <a href={`/expenses/${id}`} className="exp-item exp-item--link">
                        <span className="exp-item__note">{tournaments.get(id)!.name}</span>
                        <span className="exp-item__amount">
                          {results.length > 0 ? formatNet(earned, spent) : formatShownTotal(spent)}
                        </span>
                        <span aria-hidden="true">›</span>
                      </a>
                    </li>
                  );
                })}
              </ul>

              {isConverted([...expenses, ...results]) && (
                <p className="exp-rate-note">Converted at the exchange rate for the tournament week. Your bank&rsquo;s rate may differ a little.</p>
              )}
              {results.length > 0 && <p className="exp-rate-note">Prize money is before tax.</p>}
            </>
          )}
        </>
      )}
    </main>
  );
}
