// Grand Slam entry cuts, researched by hand from official cut-off tables and
// published entry/acceptance lists. Slams don't post acceptance lists on
// ProTennisLive (their posting URLs are placeholders or results-only draws),
// so these numbers can't come from the regular cut importer. Each one here is
// backed by the source stored alongside it, and /api/import-slam-cuts upserts
// them (fill-only, except rows marked replaceExisting).
//
// Semantics: `cut` is the LAST DIRECT ACCEPTANCE ranking at the entry
// deadline: the "Original Cut Off" on an official acceptance list, which is
// what ATP PlayerZone's Cut-Offs table reports for the Slams. Doubles cuts are
// combined (joint) rankings, each player counting his better of singles or
// doubles ranking. The Slams publish no after-withdrawals cut, so there is no
// separate post-alternates number.
//
// Add new editions as they are verified. The nightly sync imports them.

export type SlamCutEntry = {
  /** Tournament slug: the main event for singles main / doubles, the
   * "<slam>-qualifying-<city>" event for singles qualifying. */
  slug: string;
  year: number;
  eventType: 'singles' | 'doubles';
  drawType: 'main' | 'qualifying';
  cut: number;
  /** URL of the cut-off table / published entry list the number came from. */
  source: string;
  note?: string;
  /** Overwrite a different cut already in the DB. Only for official sources
   * (PlayerZone, an official acceptance list): they supersede the rough
   * hand-entered numbers that filled these rows before. */
  replaceExisting?: boolean;
};

type Slam = 'AO' | 'RG' | 'WIM' | 'USO';

export const SLAM_SLUGS: Record<Slam, { main: string; qualifying: string }> = {
  AO: { main: 'australian-open-melbourne', qualifying: 'australian-open-qualifying-melbourne' },
  RG: { main: 'roland-garros-paris', qualifying: 'roland-garros-qualifying-paris' },
  WIM: { main: 'wimbledon-london', qualifying: 'wimbledon-qualifying-london' },
  USO: { main: 'us-open-new-york', qualifying: 'us-open-qualifying-new-york' },
};

// ATP PlayerZone > Tournaments > Cut-Offs (Tour tab), 2023-2025 read 2026-11-12
// and 2026 read 2026-12-30 (2023-2025 re-checked then, unchanged). Columns: MD
// singles, Q singles, MD doubles (advance). The page offers 2023 onward.
export const PLAYERZONE_CUTOFFS_URL = 'https://www.atppz.com/tournaments/cut-offs';
const PLAYERZONE_CUTOFFS: Array<[Slam, number, number, number, number]> = [
  // slam, year, MD singles, Q singles, MD doubles
  ['AO', 2023, 98, 226, 149],
  ['RG', 2023, 97, 220, 150],
  ['WIM', 2023, 97, 221, 137],
  ['USO', 2023, 95, 221, 144],
  ['AO', 2024, 97, 228, 140],
  ['RG', 2024, 98, 220, 135],
  ['WIM', 2024, 98, 225, 129],
  ['USO', 2024, 98, 219, 135],
  ['AO', 2025, 98, 231, 160],
  ['RG', 2025, 100, 218, 145],
  ['WIM', 2025, 100, 225, 149],
  ['USO', 2025, 101, 225, 131],
  ['AO', 2026, 101, 230, 162],
  ['RG', 2026, 102, 224, 154],
  ['WIM', 2026, 103, 227, 144],
  ['USO', 2026, 101, 220, 137],
];

const playerZoneEntries: SlamCutEntry[] = PLAYERZONE_CUTOFFS.flatMap(([slam, year, ms, qs, md]) => {
  const note = `ATP PlayerZone cut-offs table, ${year}: MD ${ms} / Q ${qs} / doubles ${md}.`;
  const base = { year, source: PLAYERZONE_CUTOFFS_URL, replaceExisting: true };
  return [
    { ...base, slug: SLAM_SLUGS[slam].main, eventType: 'singles', drawType: 'main', cut: ms, note },
    { ...base, slug: SLAM_SLUGS[slam].qualifying, eventType: 'singles', drawType: 'qualifying', cut: qs, note },
    { ...base, slug: SLAM_SLUGS[slam].main, eventType: 'doubles', drawType: 'main', cut: md, note },
  ] satisfies SlamCutEntry[];
});

// Editions PlayerZone doesn't cover (2022), each verified against the published
// list it cites.
const otherEntries: SlamCutEntry[] = [
  {
    slug: SLAM_SLUGS.AO.main,
    year: 2022,
    eventType: 'singles',
    drawType: 'main',
    cut: 108,
    source:
      'https://web.archive.org/web/20211208130647/https://tennisuptodate.com/atp/2022-australian-open-atp-entry-list-with-djokovic-medvedev-nadal',
    note: 'Original entry list at deadline (Dec 2021); last direct acceptance Sam Querrey, ranked 108.',
  },
  {
    slug: SLAM_SLUGS.USO.main,
    year: 2022,
    eventType: 'singles',
    drawType: 'main',
    cut: 101,
    source:
      'https://www.usta.com/en/home/pro/pro-media---news/serena-in--u-s--leads-all-nations-in-initial-2022-us-open-single.html',
    note: 'USTA initial entry list (rankings of July 18, 2022): "The current cut-off in the men\'s field is No. 101".',
  },
  {
    slug: SLAM_SLUGS.WIM.qualifying,
    year: 2022,
    eventType: 'singles',
    drawType: 'qualifying',
    cut: 245,
    source: 'https://www.wimbledon.com/pdf/update/referees/2022/QS_Entries.pdf',
    note:
      'Official qualifying entry list (rank date 23/05/2022): Gonzalo Lama (246) came in as a replacement, so the last original direct acceptance is Lukas Klein, 245.',
    replaceExisting: true,
  },
  {
    slug: SLAM_SLUGS.RG.qualifying,
    year: 2022,
    eventType: 'singles',
    drawType: 'qualifying',
    cut: 231,
    source:
      'https://fft-rg-commun-news.cdn.prismic.io/fft-rg-commun-news/52ce7396-405d-4aa3-ae8d-b1bd2c385952_Tableau+Qualif+Messieurs+au+11+mai+%28entries+order%29+-+Roland-Garros+2022.pdf',
    note:
      'Official acceptance list of 11 May 2022: last direct acceptance Thiago Seyboth Wild, 231, alternates from 232. The deadline cut was no deeper than this.',
    replaceExisting: true,
  },
];

export const SLAM_CUTS: SlamCutEntry[] = [...playerZoneEntries, ...otherEntries];
