'use client';

import { useEffect, useState } from 'react';
import { accountApi } from '@/lib/account-client';
import { noteGoodMoment } from '@/lib/review-prompt';
import {
  CURRENCIES,
  EXPENSE_CATEGORIES,
  NOTE_MAX,
  AS_PAID,
  formatNet,
  formatMoney,
  formatShownTotal,
  isConverted,
  parseAmount,
  type ExpenseCategory,
  type ShownExpense,
  type ShownResult,
} from '@/lib/expenses-core';
import CurrencySelect from '@/components/CurrencySelect';

// One tournament week's expenses: the total, a quick-add form (pick a
// category, type the amount) and the list grouped by category. The currency
// sticks to whatever was used last.

const CURRENCY_KEY = 'tc-expense-currency';

// Line icons for the category buttons.
const ICONS: Record<ExpenseCategory, string> = {
  flights: 'M10.5 4a1.5 1.5 0 0 1 3 0v5l7.5 4.5v2L13.5 13v5l2 1.5V21l-3.5-1-3.5 1v-1.5l2-1.5v-5L3 15.5v-2L10.5 9z',
  hotel: 'M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6M7 12.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5z',
  transportation: 'M5 17h14v-5l-2-5H7l-2 5zM5 12h14M7.5 17v2.5M16.5 17v2.5M8 14.5h.01M16 14.5h.01',
  food: 'M7 3v18M4.5 3v5a2.5 2.5 0 0 0 5 0V3M17 21V3c-2.5 1.5-3.5 4-3.5 7.5V14H17',
  // A racket.
  stringing: 'M15 15c-3.6 0-6-2.4-6-6s2.4-6 6-6 6 2.4 6 6-2.4 6-6 6zM10.8 13.2 3 21M12 6.5v5M15 5v8M18 6.5v5M11.5 9h7',
  equipment: 'M4 8h16v12H4zM9 8V6a3 3 0 0 1 6 0v2M4 13h16',
  misc: 'M5 12h.01M12 12h.01M19 12h.01',
};
// Two names are too long for a quarter of a phone's width.
const SHORT: Partial<Record<ExpenseCategory, string>> = { transportation: 'Transport', misc: 'Misc' };

export default function ExpenseTracker({
  editionId,
  initial,
  display,
  results = [],
  label,
  children,
}: {
  editionId: string;
  initial: ShownExpense[];
  /** The currency totals are shown in, or AS_PAID. */
  display: string;
  results?: ShownResult[];
  /** Which tournament this is, e.g. "Ankara · 2025", named when a cost is saved. */
  label: string;
  /** The result card, shown between the totals and the add form. */
  children?: React.ReactNode;
}) {
  const [expenses, setExpenses] = useState(initial);
  const [category, setCategory] = useState<ExpenseCategory>('flights');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(initial[0]?.currency ?? 'USD');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // The expense being changed, if any: the form then saves over it.
  const [editing, setEditing] = useState<string | null>(null);
  // Says where the last cost went, so a wrong page is noticed straight away.
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const last = localStorage.getItem(CURRENCY_KEY);
      if (last && (CURRENCIES as readonly string[]).includes(last)) setCurrency(last);
    } catch {
      // storage blocked — keep the default
    }
  }, []);

  function pickCurrency(next: string) {
    setCurrency(next);
    try {
      localStorage.setItem(CURRENCY_KEY, next);
    } catch {
      // ignore
    }
  }

  function startEdit(x: ShownExpense) {
    setEditing(x.id);
    setCategory(x.category);
    setAmount((x.amountCents / 100).toFixed(2));
    setCurrency(x.currency);
    setNote(x.note ?? '');
    setError(null);
    document.querySelector('.exp-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function stopEdit() {
    setEditing(null);
    setAmount('');
    setNote('');
    setError(null);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (parseAmount(amount) === null) return setError('Enter an amount, like 45 or 45.50.');
    setBusy(true);
    setError(null);
    const fields = { category, amount, currency, note };
    const result = editing
      ? await accountApi<{ expense: ShownExpense }>('/api/expenses', 'PATCH', { id: editing, ...fields })
      : await accountApi<{ expense: ShownExpense }>('/api/expenses', 'POST', { editionId, ...fields });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setExpenses((list) =>
      editing ? list.map((x) => (x.id === editing ? result.expense : x)) : [result.expense, ...list]
    );
    const amountText = formatMoney(result.expense.amountCents, result.expense.currency);
    setConfirmation(editing ? `Saved ${amountText} at ${label}.` : `Added ${amountText} to ${label}.`);
    stopEdit();
    if (!editing) void noteGoodMoment();
  }

  async function remove(id: string) {
    setRemoving(id);
    setError(null);
    const result = await accountApi('/api/expenses', 'DELETE', { id });
    setRemoving(null);
    if (!result.ok && result.status !== 404) return setError(result.error);
    setExpenses((list) => list.filter((x) => x.id !== id));
    if (editing === id) stopEdit();
  }

  return (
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
          <dd data-testid="exp-total">
            {expenses.length ? formatShownTotal(expenses) : formatMoney(0, display === AS_PAID ? currency : display)}
          </dd>
        </div>
        {results.length > 0 && (
          <div>
            <dt>Net</dt>
            <dd data-testid="exp-net">{formatNet(results, expenses)}</dd>
          </div>
        )}
      </dl>
      <CurrencySelect value={display} />
      {children}

      <h2 className="exp-group__head"><span>{editing ? 'Edit expense' : 'Add an expense'}</span></h2>
      <form className="exp-form" onSubmit={add}>
        <div className="exp-chips" role="radiogroup" aria-label="Category">
          {EXPENSE_CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={category === c.key}
              aria-label={c.label}
              className={`exp-chip${category === c.key ? ' exp-chip--on' : ''}`}
              onClick={() => setCategory(c.key)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={c.key === 'misc' ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={ICONS[c.key]} />
              </svg>
              <span>{SHORT[c.key] ?? c.label}</span>
            </button>
          ))}
        </div>
        <div className="exp-form__row">
          <select className="field-input exp-form__currency" value={currency} onChange={(e) => pickCurrency(e.target.value)} aria-label="Currency">
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            className="field-input exp-form__amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            aria-label="Amount"
          />
        </div>
        <input
          className="field-input"
          value={note}
          maxLength={NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional), e.g. 2 rackets restrung"
          aria-label="Note"
        />
        <button type="submit" className="btn btn--primary" disabled={busy || !amount.trim()}>
          {editing ? (busy ? 'Saving…' : 'Save changes') : busy ? 'Adding…' : 'Add expense'}
        </button>
        {editing && (
          <button type="button" className="btn" onClick={stopEdit} disabled={busy}>
            Cancel
          </button>
        )}
        {error && (
          <p role="alert" className="form-status form-status--error">
            {error}
          </p>
        )}
        {confirmation && !error && (
          <p role="status" className="form-status form-status--ok">
            {confirmation}
          </p>
        )}
      </form>

      {isConverted([...expenses, ...results]) && (
        <p className="exp-rate-note">Converted at the exchange rate for the tournament week. Your bank&rsquo;s rate may differ a little.</p>
      )}

      {expenses.length === 0 ? (
        <p className="saved__empty">Nothing logged yet for this tournament.</p>
      ) : (
        EXPENSE_CATEGORIES.map((c) => {
          const rows = expenses.filter((x) => x.category === c.key);
          if (!rows.length) return null;
          return (
            <section key={c.key} className="exp-group">
              <h2 className="exp-group__head">
                <span>{c.label}</span>
                <span>{formatShownTotal(rows)}</span>
              </h2>
              <ul className="saved-list">
                {rows.map((x) => (
                  <li key={x.id} className={`exp-item${editing === x.id ? ' exp-item--editing' : ''}`}>
                    <button type="button" className="exp-item__edit" onClick={() => startEdit(x)} aria-label={`Edit ${c.label} ${formatMoney(x.amountCents, x.currency)}`}>
                    <span className="exp-item__note">{x.note ?? c.label}</span>
                    <span className="exp-item__amount">
                      {formatMoney(x.amountCents, x.currency)}
                      {x.shownCurrency !== x.currency && (
                        <small className="exp-item__converted">{formatMoney(x.shownCents, x.shownCurrency)}</small>
                      )}
                    </span>
                    <span className="exp-item__pencil" aria-hidden="true">✎</span>
                    </button>
                    <button
                      type="button"
                      className="exp-item__remove"
                      onClick={() => remove(x.id)}
                      disabled={removing === x.id}
                      aria-label={`Remove ${c.label} ${formatMoney(x.amountCents, x.currency)}`}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </>
  );
}
