// Tournaments whose level changed. Historical editions are often created from the newest one, so they
// inherit today's level: Dallas, Doha and Munich showed "ATP 500" for 2022-2024, with an empty doubles
// qualifying row for a draw that never existed. All three were ATP 250s until the 2025 season.
export type LevelHistoryRule = { slug: string; beforeYear: number; level: string };

export const LEVEL_HISTORY: LevelHistoryRule[] = [
  { slug: 'dallas-open-dallas', beforeYear: 2025, level: 'ATP 250' },
  { slug: 'qatar-exxonmobil-open-doha', beforeYear: 2025, level: 'ATP 250' },
  { slug: 'bmw-open-munich', beforeYear: 2025, level: 'ATP 250' },
];
