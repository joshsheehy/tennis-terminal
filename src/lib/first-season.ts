// Tournaments that did not exist before a given season. The importer can copy another event's history onto
// a new one that took over its posting code: the Lyon indoor event (new in 2026, on Marseille's old code 496)
// showed Marseille's 2022-2025 draws as its own. Those rows are hidden, not deleted.
export type FirstSeason = { slug: string; year: number };

export const FIRST_SEASONS: FirstSeason[] = [{ slug: 'grand-prix-auvergne-rhone-alpes-lyon', year: 2026 }];
