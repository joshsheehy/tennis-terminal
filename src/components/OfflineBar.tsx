'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { askWorker } from '@/lib/offline-client';

// Says so whenever what's on screen might not be current: no connection, or a
// saved copy shown because the server was too slow. An old cut must never pass
// for today's.

declare global {
  interface Window {
    /** Set by public/sw.js on a page it answers from its saved copy. */
    __tcSavedAt?: number;
  }
}

export function savedWhen(savedAt: number, now = Date.now()): string {
  const saved = new Date(savedAt);
  const time = saved.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (saved.toDateString() === new Date(now).toDateString()) return `today ${time}`;
  return `${saved.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
}

// Without telling the worker first, a recent slow answer would hand back the
// same saved copy.
async function refresh() {
  await askWorker({ type: 'fresh' }, 1000).catch(() => false);
  window.location.reload();
}

export default function OfflineBar() {
  const pathname = usePathname();
  const firstPath = useRef(pathname);
  const [online, setOnline] = useState(true);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    setSavedAt(window.__tcSavedAt ?? null);
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  // Moving to another screen without reloading fetched it fresh.
  useEffect(() => {
    if (pathname !== firstPath.current && navigator.onLine) {
      window.__tcSavedAt = undefined;
      setSavedAt(null);
    }
  }, [pathname]);

  if (pathname === '/offline' || (online && savedAt === null)) return null;

  return (
    <div className="offline-bar" role="status">
      <span>
        {!online && <strong>Offline. </strong>}
        {savedAt ? `Showing a copy saved ${savedWhen(savedAt)}.` : 'This screen may be out of date.'}
      </span>
      {online && (
        <button type="button" className="link-button" onClick={refresh}>
          Refresh
        </button>
      )}
    </div>
  );
}
