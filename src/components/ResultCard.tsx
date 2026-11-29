'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { accountApi } from '@/lib/account-client';
import { CURRENCIES, formatMoney, type ShownResult } from '@/lib/expenses-core';
import { prizeShare, roundLabel, type PrizeEvent, type PrizeTable } from '@/lib/prize-table';

// "How did you do?" One row of round buttons per event: tap the round reached
// and the payout comes from the tournament's detail sheet. N/A means you didn't
// play it. Without a sheet table, type the amount.

const EVENTS: Array<{ key: PrizeEvent; label: string }> = [
  { key: 'singles', label: 'Singles' },
  { key: 'doubles', label: 'Doubles' },
];

// Earliest exit to title; only the rounds the sheet pays are offered.
const IN_ORDER = ['Q1', 'Q2', 'R32', 'R16', 'QF', 'SF', 'F', 'W'];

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
  const router = useRouter();
  const rounds = IN_ORDER.filter((r) => table?.[event].some((row) => row.round === r));
  const [amount, setAmount] = useState(saved && !saved.round ? String(saved.amountCents / 100) : '');
  const [currency, setCurrency] = useState(saved?.currency ?? table?.currency ?? 'USD');
  const [typing, setTyping] = useState(Boolean(saved && !saved.round));
  // The button lights up at once, before the server answers.
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const manual = typing || !rounds.length;
  const current = picked ?? (saved ? saved.round : 'NA');

  async function send(method: 'PUT' | 'DELETE', body: object) {
    setBusy(true);
    setError(null);
    const result = await accountApi('/api/results', method, { editionId, event, ...body });
    setBusy(false);
    if (!result.ok) {
      setPicked(null);
      setError(result.error);
      return;
    }
    // Totals and net are worked out on the server.
    router.refresh();
  }

  function pick(round: string) {
    if (round === current && !typing) return;
    setPicked(round);
    setTyping(false);
    if (round === 'NA') send('DELETE', {});
    else send('PUT', { round });
  }

  return (
    <div className="result-row">
      <div className="result-row__head">
        <span>{label}</span>
        {!manual && current && current !== 'NA' && (
          <span className="result-row__pick">
            {roundLabel(current)} · {formatMoney(prizeShare(table!, event, current) ?? 0, table!.currency)}
          </span>
        )}
      </div>
      {rounds.length > 0 && (
        <div className="round-chips" role="radiogroup" aria-label={`${label} result`}>
          {['NA', ...rounds].map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={!typing && current === r}
              aria-label={r === 'NA' ? 'Did not play' : roundLabel(r)}
              className={`round-chip${!typing && current === r ? ' round-chip--on' : ''}`}
              onClick={() => pick(r)}
              disabled={busy}
            >
              {r === 'NA' ? 'N/A' : r}
            </button>
          ))}
        </div>
      )}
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
            placeholder="Prize money"
            aria-label={`${label} prize money`}
          />
          <button type="submit" className="btn" disabled={busy || !amount.trim()}>
            Save
          </button>
        </form>
      ) : (
        <button type="button" className="link-button result-row__other" onClick={() => setTyping(true)}>
          Type a different amount
        </button>
      )}
      {saved && manual && (
        <button
          type="button"
          className="link-button result-row__other"
          onClick={() => {
            setTyping(false);
            setAmount('');
            setPicked('NA');
            send('DELETE', {});
          }}
          disabled={busy}
        >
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
