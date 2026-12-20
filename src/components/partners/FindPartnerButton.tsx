'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

// The way into the partner finder, at the right of the top bar. Not one of NAV_LINKS: that list also builds the
// app's bottom tab bar. The number is how many players are waiting for your answer.

export default function FindPartnerButton() {
  const pathname = usePathname();
  const [count, setCount] = useState(0);

  useEffect(() => {
    let live = true;
    fetch('/api/partners?count=1', { cache: 'no-store' })
      .then((r) => r.json() as Promise<{ count?: number }>)
      .then((d) => live && setCount(d.count ?? 0))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [pathname]);

  if (pathname.startsWith('/partners') || pathname.startsWith('/login') || pathname.startsWith('/offline')) return null;
  return (
    <Link href="/partners" className="site-nav__partner" aria-label={count ? `Find partner, ${count} waiting` : 'Find partner'}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="9" cy="8" r="3.2" />
        <path d="M3 19c.6-3.3 3-5 6-5s5.4 1.7 6 5" />
        <path d="M16 5.2a3 3 0 0 1 0 5.6M17.5 14.3c2 .6 3.2 2.2 3.5 4.7" />
      </svg>
      <span className="site-nav__partner-label">Find partner</span>
      {count > 0 && <span className="site-nav__partner-count" aria-hidden="true">{count}</span>}
    </Link>
  );
}
