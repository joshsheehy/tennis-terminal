'use client';

import { useEffect, useState } from 'react';
import { accountApi } from '@/lib/account-client';
import {
  CURRENCIES,
  EXPENSE_CATEGORIES,
  NOTE_MAX,
  formatMoney,
  formatTotals,
  parseAmount,
  totalsByCurrency,
  type Expense,
  type ExpenseCategory,
} from '@/lib/expenses-core';

// One tournament week's expenses: the total, a quick-add form (pick a
// category, type the amount) and the list grouped by category. The currency
// sticks to whatever was used last.

const CURRENCY_KEY = 'tc-expense-currency';

export default function ExpenseTracker({ editionId, initial }: { editionId: string; initial: Expense[] }) {
  const [expenses, setExpenses] = useState(initial);
  const [category, setCategory] = useState<ExpenseCategory>('flights');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(initial[0]?.currency ?? 'USD');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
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

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (parseAmount(amount) === null) return setError('Enter an amount, like 45 or 45.50.');
    setBusy(true);
    setError(null);
    const result = await accountApi<{ expense: Expense }>('/api/expenses', 'POST', {
      editionId,
      category,
      amount,
      currency,
      note,
    });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setExpenses((list) => [result.expense, ...list]);
    setAmount('');
    setNote('');
  }

  async function remove(id: string) {
    setRemoving(id);
    setError(null);
    const result = await accountApi('/api/expenses', 'DELETE', { id });
    setRemoving(null);
    if (!result.ok && result.status !== 404) return setError(result.error);
    setExpenses((list) => list.filter((x) => x.id !== id));
  }

  return (
    <>
      <div className="exp-total">
        <span className="exp-total__label">Tournament total</span>
        <span className="exp-total__value" data-testid="exp-total">
          {expenses.length ? formatTotals(totalsByCurrency(expenses)) : formatMoney(0, currency)}
        </span>
      </div>

      <form className="exp-form" onSubmit={add}>
        <div className="exp-chips" role="radiogroup" aria-label="Category">
          {EXPENSE_CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={category === c.key}
              className={`exp-chip${category === c.key ? ' exp-chip--on' : ''}`}
              onClick={() => setCategory(c.key)}
            >
              {c.label}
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
          {busy ? 'Adding…' : 'Add expense'}
        </button>
        {error && (
          <p role="alert" className="form-status form-status--error">
            {error}
          </p>
        )}
      </form>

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
                <span>{formatTotals(totalsByCurrency(rows))}</span>
              </h2>
              <ul className="saved-list">
                {rows.map((x) => (
                  <li key={x.id} className="exp-item">
                    <span className="exp-item__note">{x.note ?? c.label}</span>
                    <span className="exp-item__amount">{formatMoney(x.amountCents, x.currency)}</span>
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
