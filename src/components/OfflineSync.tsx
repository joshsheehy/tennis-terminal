'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { SAVED_AHEAD_KEY, askWorker, clearPrivatePages, isAppLike, isPrivatePath, keepLoadedFiles } from '@/lib/offline-client';

// Fills the offline copies, in the iOS app and the home-screen version only.
// Tapping between screens never downloads a whole page, so without this almost
// nothing would be there when the connection drops.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export default function OfflineSync() {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  // The screen being looked at.
  useEffect(() => {
    if (!isAppLike() || !('serviceWorker' in navigator) || !navigator.onLine) return;
    const path = search ? `${pathname}?${search}` : pathname;
    const keep = () => navigator.serviceWorker.ready.then(keepLoadedFiles).catch(() => {});
    navigator.serviceWorker.ready
      .then(() => askWorker({ type: 'save', path, maxAgeMs: isPrivatePath(path) ? 0 : 10 * MINUTE }))
      .then(keep)
      .catch(() => {});
    // Again once anything loaded late has arrived.
    const later = setTimeout(keep, 5000);
    return () => clearTimeout(later);
  }, [pathname, search]);

  // The ones likely to be wanted: saved tournaments and the weeks coming up.
  useEffect(() => {
    if (!isAppLike() || !('serviceWorker' in navigator)) return;
    let running = false;
    let stopped = false;

    async function saveAhead() {
      if (running || !navigator.onLine) return;
      if (Date.now() - Number(localStorage.getItem(SAVED_AHEAD_KEY) ?? 0) < HOUR) return;
      running = true;
      try {
        await navigator.serviceWorker.ready;
        const response = await fetch('/api/offline-pages', { cache: 'no-store' });
        if (!response.ok) return;
        const { signedIn, pages } = (await response.json()) as { signedIn: boolean; pages: string[] };
        if (!signedIn) await clearPrivatePages();

        const queue = [...pages];
        let failures = 0;
        // Two at a time, and stop if the connection clearly isn't there.
        const worker = async () => {
          while (!stopped && failures < 5 && queue.length) {
            const path = queue.shift()!;
            const ok = await askWorker({ type: 'save', path, maxAgeMs: isPrivatePath(path) ? 0 : 12 * HOUR });
            failures = ok ? 0 : failures + 1;
          }
        };
        await Promise.all([worker(), worker()]);
        if (stopped || failures >= 5) return;
        await askWorker({ type: 'trim' });
        // Trimming only knows the files saved pages name.
        await keepLoadedFiles();
        localStorage.setItem(SAVED_AHEAD_KEY, String(Date.now()));
      } catch {
        // No connection: the next launch or return to the app tries again.
      } finally {
        running = false;
      }
    }

    // Let the screen someone opened finish loading first.
    const timer = setTimeout(saveAhead, 3000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void saveAhead();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return null;
}
