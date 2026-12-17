'use client';

import { useEffect, useState } from 'react';

/**
 * Whether to show the Ask tab: true only for an account the server allows (the owner, or any signed-in account when
 * Ask is open to everyone). Checked on first load, and again around the account pages so signing in or out updates
 * the tab without a reload.
 */
export function useAskAllowed(pathname: string): boolean {
  const [allowed, setAllowed] = useState(false);
  const recheck = ['/account', '/login', '/ask'].find((p) => pathname.startsWith(p)) ?? '';
  useEffect(() => {
    let current = true;
    fetch('/api/ask/access')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => current && setAllowed(j?.allowed === true))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [recheck]);
  return allowed;
}
