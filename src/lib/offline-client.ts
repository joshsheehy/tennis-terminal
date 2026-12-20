// The page's side of offline support: asking public/sw.js to keep or drop
// copies of pages. Everything here does nothing where there is no worker.

import { APP_USER_AGENT_TOKEN } from './nav';

/** Written when a save-ahead run finishes; removing it makes the next load run one. */
export const SAVED_AHEAD_KEY = 'tc-saved-ahead';

/** The iOS app, or the site added to a home screen: worth saving pages ahead for. */
export function isAppLike(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    navigator.userAgent.includes(APP_USER_AGENT_TOKEN) || window.matchMedia?.('(display-mode: standalone)').matches === true
  );
}

export function isPrivatePath(path: string): boolean {
  return /^\/(account|expenses)(\/|\?|$)/.test(path);
}

type WorkerMessage = { type: 'save'; path: string; maxAgeMs?: number } | { type: 'wipe-private' } | { type: 'trim' };

/** Sends one job to the service worker and waits for it. False if it couldn't be done. */
export async function askWorker(message: WorkerMessage, timeoutMs = 30000): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  const worker = (await navigator.serviceWorker.getRegistration())?.active;
  if (!worker) return false;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), timeoutMs);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data === true);
    };
    worker.postMessage(message, [channel.port2]);
  });
}

/**
 * Removes the signed-in person's saved pages from this phone. Called on sign
 * in, sign out and account deletion, so nobody is shown someone else's.
 */
export async function clearPrivatePages(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SAVED_AHEAD_KEY);
    await askWorker({ type: 'wipe-private' }, 3000);
    if ('caches' in window) {
      const names = await window.caches.keys();
      await Promise.all(names.filter((n) => n.startsWith('tc-private')).map((n) => window.caches.delete(n)));
    }
  } catch {
    // Storage being unavailable means there is nothing saved to remove.
  }
}

/** After a change to saved tournaments or money, so the saved copies show it. */
export async function refreshPrivatePages(): Promise<void> {
  if (!isAppLike()) return;
  await askWorker({ type: 'save', path: '/account' });
  await askWorker({ type: 'save', path: '/expenses' });
}
