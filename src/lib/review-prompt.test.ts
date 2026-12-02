import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteGoodMoment } from './review-prompt';

const request = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ request }) }));

const DAY = 86_400_000;
const asApp = (plugin: boolean) => {
  (window as unknown as { Capacitor?: object }).Capacitor = {
    isNativePlatform: () => true,
    isPluginAvailable: () => plugin,
  };
};

beforeEach(() => {
  localStorage.clear();
  request.mockClear();
});
afterEach(() => {
  delete (window as unknown as { Capacitor?: object }).Capacitor;
});

describe('noteGoodMoment', () => {
  it('does nothing on the website, or in an app without the plugin', async () => {
    for (let i = 0; i < 5; i++) await noteGoodMoment(1e12);
    asApp(false);
    for (let i = 0; i < 5; i++) await noteGoodMoment(1e12);
    expect(request).not.toHaveBeenCalled();
  });

  it('asks on the third good moment, then waits months before asking again', async () => {
    asApp(true);
    await noteGoodMoment(1e12);
    await noteGoodMoment(1e12);
    expect(request).not.toHaveBeenCalled();
    await noteGoodMoment(1e12);
    expect(request).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 6; i++) await noteGoodMoment(1e12 + 30 * DAY);
    expect(request).toHaveBeenCalledTimes(1);
    await noteGoodMoment(1e12 + 121 * DAY);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
