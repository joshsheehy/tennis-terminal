import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { BreakdownCard, PlayerPicker, usePlayerProfile } from './PlayerProfile';
import type { PlayerEntry } from '@/lib/players';

const line = (rank: number, points = 0) => ({ rank, points, dropping: 0, nextBest: 0, played: 10 });
const josh: PlayerEntry = { key: 'S0NN', atpId: 'S0NN', name: 'Joshua Sheehy', country: 'USA', singles: line(721, 45), doubles: line(197, 395) };
const harri: PlayerEntry = { key: 'H808', atpId: 'H808', name: 'Harri Heliovaara', country: 'FIN', singles: null, doubles: line(3, 8530) };

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

function stubSearch(results: PlayerEntry[]) {
  const fetchMock = vi.fn(async (url: string) => {
    void url;
    return Response.json({ ok: true, listDate: '2026-12-14', results });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('PlayerPicker', () => {
  it('searches as you type and hands back the chosen player', async () => {
    const fetchMock = stubSearch([josh]);
    const onSelect = vi.fn();
    render(<PlayerPicker label="You" selected={null} onSelect={onSelect} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'shee' } });
    const row = await screen.findByRole('button', { name: /Joshua Sheehy/ });
    expect(row.textContent).toContain('#721 singles · #197 doubles');
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/player-search?q=shee');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledWith(josh);
  });
  it('keeps an optional picker down to one link until it is tapped', async () => {
    stubSearch([harri]);
    const onSelect = vi.fn();
    render(<PlayerPicker label="Partner" addLabel="Add doubles partner" selected={null} onSelect={onSelect} />);
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ Add doubles partner' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'helio' } });
    fireEvent.click(await screen.findByRole('button', { name: /Harri Heliovaara/ }));
    expect(onSelect).toHaveBeenCalledWith(harri);
  });
  it('shows the picked player on one line with a way to change', () => {
    const onSelect = vi.fn();
    render(<PlayerPicker label="You" selected={josh} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(onSelect).toHaveBeenCalledWith(null);
  });
});

describe('usePlayerProfile', () => {
  it('fills the singles rank from the pick, and the combined rank once a partner is added', () => {
    stubSearch([]);
    const setSingles = vi.fn();
    const setDoubles = vi.fn();
    const { result } = renderHook(() => usePlayerProfile(setSingles, setDoubles));
    act(() => result.current.chooseMe(josh));
    expect(setSingles).toHaveBeenLastCalledWith(721);
    act(() => result.current.choosePartner(harri));
    // best of each: Sheehy's doubles 197 beats his singles 721; Heliovaara has doubles 3 only
    expect(setDoubles).toHaveBeenLastCalledWith(200);
    expect(result.current.pair?.total).toBe(200);
    act(() => result.current.choosePartner(null));
    expect(setDoubles).toHaveBeenLastCalledWith(null);
    act(() => result.current.clear());
    expect(result.current.me).toBeNull();
    expect(localStorage.getItem('swings.player')).toBeNull();
  });
  it('refreshes a remembered pick from the weekly list on the next visit', async () => {
    localStorage.setItem('swings.player', JSON.stringify(josh));
    localStorage.setItem('swings.partner', JSON.stringify(harri));
    const fresh = { ...josh, singles: line(700, 50), doubles: line(190, 400) };
    const fetchMock = stubSearch([fresh, harri]);
    const setSingles = vi.fn();
    const setDoubles = vi.fn();
    const { result } = renderHook(() => usePlayerProfile(setSingles, setDoubles));
    await waitFor(() => expect(setSingles).toHaveBeenCalledWith(700));
    expect(setDoubles).toHaveBeenCalledWith(193);
    expect(String(fetchMock.mock.calls[0][0])).toContain('keys=S0NN%2CH808');
    expect(result.current.me?.singles?.rank).toBe(700);
  });
  it('keeps the stored numbers if the list is unreachable', async () => {
    localStorage.setItem('swings.player', JSON.stringify(josh));
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const setSingles = vi.fn();
    const { result } = renderHook(() => usePlayerProfile(setSingles, vi.fn()));
    await waitFor(() => expect(result.current.me?.name).toBe('Joshua Sheehy'));
    expect(setSingles).not.toHaveBeenCalled();
  });
});

describe('BreakdownCard', () => {
  it('lists what leaves, by Monday', async () => {
    const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    const ev = (id: string, name: string, points: number, dropDate: string, counts: boolean) => ({ id, name, date: '2026-01-01', round: 'SF', points, dropDate, counts, type: 'CH' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ok: true,
          singles: { listDate: '2026-12-14', rank: 721, points: 45, events: [ev('a', 'Glasgow CH', 17, inDays(14), true), ev('b', 'Idle CH', 6, inDays(300), false)] },
        })
      )
    );
    render(<BreakdownCard player={josh} />);
    expect(await screen.findByText(/Glasgow CH \(SF\) 17/)).toBeTruthy();
    expect(screen.getByText(/if replaced/)).toBeTruthy();
  });
  it('says so when a player has no breakdown yet', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));
    render(<BreakdownCard player={josh} />);
    expect(await screen.findByText(/No breakdown stored for Joshua Sheehy/)).toBeTruthy();
  });
});
