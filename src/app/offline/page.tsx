import type { Metadata } from 'next';

// Shown by the service worker for a screen that wasn't saved on this phone.
// Precached at install, so it must stay a static route with no server data.
// Plain links on purpose: a full load is what the worker can answer.
export const metadata: Metadata = {
  title: 'You’re offline',
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return (
    <main
      style={{
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: '2rem',
        gap: '0.5rem',
      }}
    >
      <h1 style={{ fontSize: '1.25rem', color: 'var(--text-strong)' }}>You’re offline</h1>
      <p style={{ color: 'var(--text-muted)', maxWidth: '28rem' }}>
        This screen isn’t saved on this phone, so it needs a connection. What you’ve saved and
        looked at is still here.
      </p>
      <p style={{ display: 'flex', gap: '1.25rem', marginTop: '0.75rem' }}>
        <a href="/cuts">Cuts calendar</a>
        <a href="/account">Saved</a>
      </p>
    </main>
  );
}
