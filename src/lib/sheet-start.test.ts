import { describe, expect, it, vi } from 'vitest';

vi.mock('./db', () => ({ pool: {} }));

import { sheetStartDate } from './edition-conditions';

describe('sheetStartDate', () => {
  it('reads both ways a sheet prints its week', () => {
    expect(sheetStartDate('Rome, Italy8 - 15 May 2022')?.toISOString().slice(0, 10)).toBe('2022-05-08');
    expect(sheetStartDate('29 December — 4 January 2027')?.toISOString().slice(0, 10)).toBe('2026-12-29');
    expect(sheetStartDate('No date here')).toBeNull();
  });
});
