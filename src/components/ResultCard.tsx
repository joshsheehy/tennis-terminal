'use client';

import { useState } from 'react';
import { accountApi } from '@/lib/account-client';
import { CURRENCIES, formatMoney, type ShownResult } from '@/lib/expenses-core';
import { prizeShare, roundLabel, type PrizeEvent, type PrizeTable } from '@/lib/prize-table';

// "How did you do?" Pick the round reached and the payout comes from the
// tournament's detail sheet; without a sheet table, type the amount.

const EVENTS: Array<{ key: PrizeEvent; label: string }> = [
  { key: 'singles', label: 'Singles' },
  { key: 'doubles', label: 'Doubles' },
];

function EventRow({
  editionId,
  event,
  label,
  table,
  saved,
}: {
  editionId: string;
  event: PrizeEvent;
  label: string;
  table: PrizeTable | null;
  saved: ShownResult | undefined;
}) {
  const options = table?.[event] ?? [];
  const [amount, setAmount] = useState(saved && !saved.round ? String(saved.amountCents / 100) : '');
  const [currency, setCurrency] = useState(saved?.currency ?? table?.currency ?? 'USD');
  const [typing, setTyping] = useState(Boolean(saved && !saved.round));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const manual = typing || !options.length;

  async function send(method: 'PUT' | 'DELETE', body: object) {
    setBusy(true);
    setError(null);
    const result = await accountApi('/api/results', method, { editionId, event, ...body });
    if (!result.ok) {
      setBusy(false);
      setError(result.error);
      return;
    }
    // Totals and net are worked out on the server.
    window.location.reload();
  }

  function pick(value: string) {
    if (value === 'manual') return setTyping(true);
    if (value) send('PUT', { round: value });
    else if (saved) send('DELETE', {});
  }

  return (
    <div className="result-row">
      <span className="result-row__event">{label}</span>
      {manual ? (
        <form
          className="result-row__manual"
          onSubmit={(e) => {
            e.preventDefault();
            if (amount.trim()) send('PUT', { amount, currency });
          }}
        >
          <select className="field-input" value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label={`${label} prize currency`}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <input
            className="field-input"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Prize"
            aria-label={`${label} prize money`}
          />
          <button type="submit" className="btn" disabled={busy || !amount.trim()}>
            Save
          </button>
        </form>
      ) : (
        <select className="field-input result-row__round" value={saved?.round ?? ''} onChange={(e) => pick(e.target.value)} disabled={busy} aria-label={`${label} result`}>
          <option value="">{saved ? 'Remove' : 'Round reached…'}</option>
          {options.map((o) => (
            <option key={o.round} value={o.round}>
              {roundLabel(o.round)} · {formatMoney(prizeShare(table!, event, o.round)!, table!.currency)}
            </option>
          ))}
          <option value="manual">Other amount…</option>
        </select>
      )}
      {saved && manual && (
        <button type="button" className="link-button" onClick={() => send('DELETE', {})} disabled={busy}>
          Remove
        </button>
      )}
      {error && <p className="form-status form-status--error">{error}</p>}
    </div>
  );
}

export default function ResultCard({ editionId, table, results }: { editionId: string; table: PrizeTable | null; results: ShownResult[] }) {
  return (
    <section className="result-card" aria-label="Result and prize money">
      <h2 className="result-card__title">Result &amp; prize money</h2>
      {EVENTS.map((e) => (
        <EventRow key={e.key} editionId={editionId} event={e.key} label={e.label} table={table} saved={results.find((r) => r.event === e.key)} />
      ))}
      <p className="result-card__note">
        {table ? (
          <>
            Amounts are from this tournament&rsquo;s detail sheet, <strong>before tax</strong>
            {table.tax ? ` (tax withheld: ${table.tax})` : ''}. Doubles shows your half.
          </>
        ) : (
          'No payout table for this tournament, so type what you earned. For doubles, enter your share.'
        )}
      </p>
    </section>
  );
}
