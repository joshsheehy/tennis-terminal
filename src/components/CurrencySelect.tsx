'use client';

import { useState } from 'react';
import { accountApi } from '@/lib/account-client';
import { AS_PAID, CURRENCIES } from '@/lib/expenses-core';

// Which currency expense totals are shown in. Saved on the account, so it
// follows the player to every screen and the emailed report.
export default function CurrencySelect({ value }: { value: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(currency: string) {
    setBusy(true);
    setError(null);
    const result = await accountApi('/api/expenses/currency', 'PUT', { currency });
    if (!result.ok) {
      setBusy(false);
      setError(result.error);
      return;
    }
    // Every total on the page is worked out on the server.
    window.location.reload();
  }

  return (
    <label className="exp-currency">
      Show totals in
      <select className="field-input" value={value} onChange={(e) => change(e.target.value)} disabled={busy}>
        {CURRENCIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
        <option value={AS_PAID}>As paid</option>
      </select>
      {error && <span className="form-status form-status--error">{error}</span>}
    </label>
  );
}
