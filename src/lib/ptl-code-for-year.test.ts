import { describe, expect, it, vi } from 'vitest';
import { ptlCodeForYear } from './ptl-code-overrides';

vi.mock('./db', () => ({ pool: { query: vi.fn() }, withTransaction: vi.fn() }));

describe('ptlCodeForYear', () => {
  it('uses the code each season was posted under', () => {
    expect([2024, 2026, 2027].map((y) => ptlCodeForYear('sao-paulo-sao-paulo', '3071', y))).toEqual(['2953', '3071', '3071']);
    expect([2025, 2026, 2027].map((y) => ptlCodeForYear('soma-bay-soma-bay', '3039', y))).toEqual(['3039', '3055', '3039']);
  });

  it('leaves every other tournament on its one code', () => {
    expect(ptlCodeForYear('itajai-itajai', '1234', 2023)).toBe('1234');
  });
});

describe('sheetNamesCity', () => {
  it('ignores accents, spacing, numbering and qualifiers', async () => {
    const { sheetNamesCity } = await import('./edition-conditions');
    expect(sheetNamesCity('CITY:\tNoumea, New Caledonia', 'Nouméa')).toBe(true);
    expect(sheetNamesCity('SOMABAY OPEN', 'Soma Bay 1')).toBe(true);
    expect(sheetNamesCity('Lyon, France', 'Lyon (Decines-Charpieu)')).toBe(true);
    expect(sheetNamesCity('Cesenatico, Italy', 'Koblenz')).toBe(false);
  });
});
