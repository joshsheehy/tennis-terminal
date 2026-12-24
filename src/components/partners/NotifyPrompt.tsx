'use client';

import { useEffect, useState } from 'react';
import { enablePush, isNativeApp, pushIsOn, refreshPushRegistration } from '@/lib/native-push';
import s from './Partners.module.css';

/**
 * In the app, for a phone that would not hear about a partner request: a button that turns notifications on.
 * A phone that already has them is re-registered, so one that switched them on before signing in joins the account.
 */
export default function NotifyPrompt() {
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!isNativeApp()) return;
    let live = true;
    pushIsOn()
      .then(async (on) => {
        if (on) await refreshPushRegistration();
        else if (live) setOff(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (!off) return null;

  const turnOn = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const result = await enablePush();
      if (result.ok) setOff(false);
      else setProblem(result.message);
    } catch {
      setProblem("Couldn't turn notifications on. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={s.card}>
      <h2 className={s.cardTitle}>Know when someone asks</h2>
      <p className={s.muted}>
        Notifications are off on this phone. Turning them on also sends entry-deadline reminders, which you can change in Alerts.
      </p>
      <button type="button" className={s.primary} disabled={busy} onClick={() => void turnOn()}>
        Turn on notifications
      </button>
      {problem && <p className={s.error} role="alert">{problem}</p>}
    </section>
  );
}
