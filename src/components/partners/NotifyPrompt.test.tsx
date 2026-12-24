// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NotifyPrompt from './NotifyPrompt';

const push = vi.hoisted(() => ({ isNativeApp: vi.fn(), pushIsOn: vi.fn(), enablePush: vi.fn(), refreshPushRegistration: vi.fn() }));
vi.mock('@/lib/native-push', () => push);

beforeEach(() => {
  vi.resetAllMocks();
  push.isNativeApp.mockReturnValue(true);
  push.refreshPushRegistration.mockResolvedValue(undefined);
});
afterEach(cleanup);

const button = () => screen.queryByRole('button', { name: 'Turn on notifications' });

describe('NotifyPrompt', () => {
  it('offers notifications to a phone without them, and goes away once they are on', async () => {
    push.pushIsOn.mockResolvedValue(false);
    push.enablePush.mockResolvedValue({ ok: true, prefs: null });
    render(<NotifyPrompt />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
    await waitFor(() => expect(button()).toBeNull());
  });

  it('says why when iOS refuses', async () => {
    push.pushIsOn.mockResolvedValue(false);
    push.enablePush.mockResolvedValue({ ok: false, reason: 'denied', message: 'Turn them on in iPhone Settings.' });
    render(<NotifyPrompt />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Turn them on in iPhone Settings.');
  });

  it('re-registers a phone that has them and shows nothing', async () => {
    push.pushIsOn.mockResolvedValue(true);
    render(<NotifyPrompt />);
    await waitFor(() => expect(push.refreshPushRegistration).toHaveBeenCalled());
    expect(button()).toBeNull();
  });

  it('does nothing on the website', () => {
    push.isNativeApp.mockReturnValue(false);
    render(<NotifyPrompt />);
    expect(push.pushIsOn).not.toHaveBeenCalled();
    expect(button()).toBeNull();
  });
});
