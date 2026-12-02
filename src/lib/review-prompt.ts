// Asks iOS to show its own "rate this app" sheet after the player has had a few
// good moments in the app (saved a schedule, logged a cost). Never on launch,
// never with our own pop-up (App Review guideline 5.6.1); iOS decides whether
// the sheet really appears, at most three times a year. Does nothing on the
// website and in app versions without the ReviewPrompt plugin (before 1.0.2).

const COUNT_KEY = 'tc-good-moments';
const ASKED_KEY = 'tc-review-asked';
const MOMENTS_NEEDED = 3;
const ASK_AGAIN_MS = 120 * 86_400_000;

type CapacitorGlobal = { isNativePlatform?: () => boolean; isPluginAvailable?: (name: string) => boolean };

export async function noteGoodMoment(now: number = Date.now()): Promise<void> {
  try {
    const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
    if (!cap?.isNativePlatform?.() || !cap.isPluginAvailable?.('ReviewPrompt')) return;
    const count = Number(localStorage.getItem(COUNT_KEY) ?? 0) + 1;
    localStorage.setItem(COUNT_KEY, String(count));
    if (count < MOMENTS_NEEDED || now - Number(localStorage.getItem(ASKED_KEY) ?? 0) < ASK_AGAIN_MS) return;
    localStorage.setItem(ASKED_KEY, String(now));
    localStorage.setItem(COUNT_KEY, '0');
    const { registerPlugin } = await import('@capacitor/core');
    // Call straight away: returning the plugin proxy from an async function hangs.
    await registerPlugin<{ request(): Promise<void> }>('ReviewPrompt').request();
  } catch {
    // asking for a rating must never get in the way
  }
}
