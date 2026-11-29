'use client';

import { useState } from 'react';
import type { Period } from '@/lib/report-period';

// What the report (page and email) covers. Choosing reloads with the period in
// the URL; custom dates wait for the Show button.
export default function PeriodSelect({ period, years }: { period: Period; years: number[] }) {
  const [key, setKey] = useState(period.key);
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const go = (query: Record<string, string>) => window.location.assign(`/expenses?${new URLSearchParams(query)}`);

  return (
    <div className="exp-period">
      <label className="exp-currency">
        Period
        <select
          className="field-input"
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            if (e.target.value !== 'custom') go({ period: e.target.value });
          }}
        >
          {years.map((y) => (
            <option key={y} value={String(y)}>
              {y} season
            </option>
          ))}
          <option value="3m">Last 3 months</option>
          <option value="custom">Choose dates…</option>
        </select>
      </label>
      {key === 'custom' && (
        <form
          className="exp-period__dates"
          onSubmit={(e) => {
            e.preventDefault();
            go({ period: 'custom', from, to });
          }}
        >
          <label>
            From
            <input type="date" className="field-input" value={from} onChange={(e) => setFrom(e.target.value)} required />
          </label>
          <label>
            To
            <input type="date" className="field-input" value={to} onChange={(e) => setTo(e.target.value)} required />
          </label>
          <button type="submit" className="btn btn--primary">
            Show
          </button>
        </form>
      )}
    </div>
  );
}
