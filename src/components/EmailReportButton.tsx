'use client';

import { useState } from 'react';
import { accountApi } from '@/lib/account-client';

// Emails a season's expenses, with a spreadsheet attached, to the account's
// own address. (A file download doesn't work inside the iPhone app.)
export default function EmailReportButton({ year, email }: { year: number; email: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setState('busy');
    setError(null);
    const result = await accountApi('/api/expenses/report', 'POST', { year });
    if (!result.ok) {
      setError(result.error);
      setState('idle');
      return;
    }
    setState('sent');
  }

  return (
    <div className="exp-report">
      <button type="button" className="btn btn--primary" onClick={send} disabled={state !== 'idle'}>
        {state === 'busy' ? 'Sending…' : state === 'sent' ? 'Report sent' : 'Email me the report'}
      </button>
      <p className={error ? 'form-status form-status--error' : 'alerts-settings__hint'} role="status">
        {error ?? (state === 'sent' ? `Check ${email}.` : `A spreadsheet of every ${year} expense, sent to ${email}.`)}
      </p>
    </div>
  );
}
