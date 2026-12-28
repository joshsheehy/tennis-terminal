import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import ExpenseTracker from '@/components/ExpenseTracker';
import ReloadOnReturn from '@/components/ReloadOnReturn';
import ResultCard from '@/components/ResultCard';
import { parseEditionIds } from '@/lib/auth-core';
import { currentUserFromCookies } from '@/lib/auth-request';
import { getEditionsWithCutoffsByIds } from '@/lib/db';
import { getDisplayCurrency, listExpenses } from '@/lib/expenses';
import { listResults, loadPrizeTable } from '@/lib/trip-results';
import { levelInkClass } from '@/lib/level-ink';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Expenses', robots: { index: false } };

const fmtDay = (d: string | Date | null) =>
  d ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(d)) : null;

export default async function TournamentExpensesPage({
  params,
  searchParams,
}: {
  params: Promise<{ editionId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [editionId] = parseEditionIds([(await params).editionId]);
  const tab = (await searchParams).tab;
  if (!editionId) notFound();
  const user = await currentUserFromCookies();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/expenses/${editionId}`)}`);

  const [rows, expenses, display, results, prizeTable] = await Promise.all([
    getEditionsWithCutoffsByIds([editionId]),
    listExpenses(user.id, editionId),
    getDisplayCurrency(user.id),
    listResults(user.id, editionId),
    // A failed lookup just means typing the prize in.
    loadPrizeTable(editionId).catch(() => null),
  ]);
  if (!rows.length) notFound();
  const e = rows[0].edition;
  const dates = [fmtDay(e.start_date), fmtDay(e.end_date)].filter(Boolean).join(' – ');
  // The season goes in the title and the place in the line below, so a tournament
  // that comes round every year can't be mistaken for another year's.
  const where = [e.city, e.country].filter(Boolean).join(', ');

  return (
    <main className="page page--slim">
      <ReloadOnReturn />
      <a href={tab === 'past' || tab === 'upcoming' ? `/account?tab=${tab}` : '/account'} className="back-link">← Back to Saved</a>
      <h1 className="page-title" style={{ margin: '8px 0 4px' }}>
        {e.name.replace(/,\s*[A-Z]{2}$/, '')} <span className="exp-title__year">· {e.year}</span>
      </h1>
      <p className="page-lede" style={{ marginBottom: 18 }}>
        {where ? `${where} · ` : ''}
        <span className={levelInkClass(e.level)}>{e.level}</span>
        {dates ? ` · ${dates}, ${e.year}` : ''}
      </p>
      <ExpenseTracker
        key={editionId}
        editionId={editionId}
        label={`${e.name.replace(/,\s*[A-Z]{2}$/, '')} · ${e.year}`}
        initial={expenses}
        display={display}
        results={results}
      >
        <ResultCard editionId={editionId} table={prizeTable} results={results} />
      </ExpenseTracker>
      <p className="page-footnote" style={{ marginTop: 18 }}>
        Only you can see this. <Link href="/expenses">See your reports</Link>
      </p>
    </main>
  );
}
