'use client';

import { useEffect } from 'react';

// Swiping back (or the Back gesture) can bring a page back from the phone's
// page cache exactly as it was left: a Saved list without the cost just added,
// or a tournament's page from before it changed. Reload it then, so what's on
// screen is what's saved.
export default function ReloadOnReturn() {
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);
  return null;
}
