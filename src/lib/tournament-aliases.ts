// Registry of known duplicate slugs that a specific data source keeps
// recreating under an alternate spelling of a tournament that already has a
// canonical row.
//
// WHY THIS EXISTS: three importers (import-challenger-season, sync-atp-
// schedule, import-atp-schedule) each independently derive a tournament's
// slug from whatever name their own source text gives them, and only skip
// that if they can match the row to the static catalogue by PROTENNISLIVE
// CODE first. A tournament discovered under a name the catalogue doesn't
// carry a code for — or that a source's code lookup misses for its own
// reasons — falls straight through to "slugify this text," with no
// cross-check against tournaments the DB already has under a different
// spelling.
//
// /api/dedupe-by-code cleans up the case where two such rows DO share a code
// (that's how the Fujairah Open/Fujairah 1 duplicate resolved itself
// overnight, unprompted). It has nothing to work with when the duplicate has
// no code at all — which is exactly the shape of this bug: "Mouilleron-le-
// Captif" (the ATP archive's and JeffSackmann's name for the venue) kept
// recreating itself under its own slug, night after night, because it never
// carried the code that would let dedupe-by-code find it. A one-off
// /api/merge-tournaments run fixes the state for a day; the next sync
// recreates the ghost from the same source text.
//
// So: record the alias once, and /api/resolve-tournament-aliases (wired into
// both nightly workflows, after everything that could have recreated one)
// merges it back into the canonical row every time, the same way
// cancelled-editions.ts's sweep re-applies a cancellation every night rather
// than trusting a one-time database edit to stick.
//
// ADDING ONE: when a merge-tournaments run fixes a duplicate today and you
// have reason to think the same source will recreate it (no shared code, or
// it already came back once), add it here instead of just merging by hand.

export type TournamentAlias = {
  /** The duplicate slug a source keeps generating. */
  aliasSlug: string;
  /** The slug carrying the tournament's real history — merges land here. */
  canonicalSlug: string;
  reason: string;
};

export const TOURNAMENT_ALIASES: TournamentAlias[] = [
  {
    aliasSlug: 'mouilleron-le-captif',
    canonicalSlug: 'open-de-vendee',
    reason:
      'The ATP results archive and JeffSackmann both name the venue rather than the event ' +
      '("Mouilleron-le-Captif" / "Mouilleron le Captif") while the official calendar and ' +
      'ProTennisLive call it "Open de Vendée". No shared code to catch it via dedupe-by-code, ' +
      'so it recreates itself under this slug on the next sync unless resolved here.',
  },
  {
    aliasSlug: 'plovdiv-challenger',
    canonicalSlug: 'plovdiv',
    reason:
      'The 22 June 2026 Plovdiv Challenger was created twice. It is played on clay, which is what ' +
      '"plovdiv" has; "plovdiv-challenger" carried it as a hard court, and held the imported cuts. ' +
      'Merging into "plovdiv" keeps the clay edition and folds those cuts into it.',
  },
  {
    aliasSlug: 'florianopolis',
    canonicalSlug: 'engie-open',
    reason:
      'Same Florianópolis Challenger under its city name and its sponsor name. "engie-open" carries ' +
      'the history (2022-2025, with cuts); "florianopolis" only the 2026 edition.',
  },
  {
    aliasSlug: 'san-gregorio-di-catania',
    canonicalSlug: 'catania',
    reason:
      'Same Catania Challenger (12 October 2026) under the town it is played in and the city name. ' +
      'Neither has history, so the shorter, city-named slug is canonical.',
  },
  {
    aliasSlug: 'la-paz-1',
    canonicalSlug: 'la-paz',
    reason:
      'Same La Paz Challenger (7 December 2026, 2026 week 49) under two ' +
      'names from two different revisions of the official combined calendar PDF (2026-09-10 called ' +
      'it "La Paz"; 2026-09-18, after a second La Paz event was added to the calendar, called it ' +
      '"La Paz 1" to disambiguate). No shared code to catch it via dedupe-by-code, so a one-off ' +
      'merge-tournaments run on 2026-10-06 recreated itself by 2026-10-12 on the next calendar sync.',
  },
  {
    aliasSlug: 'chisinau-1',
    canonicalSlug: 'chisinau-chisinau',
    reason:
      'Same Chișinău Challenger 100 (25 May 2026): the official calendar calls it "Chisinau 1" (a ' +
      'second Chisinau, "Chisinau 2", is 30 Nov and stays separate as chisinau-2) while the catalogue ' +
      'calls it "Chișinău". dedupe-by-code only caught it on nights chisinau-1 had picked up a code, ' +
      'so it sat on the schedule twice in between.',
  },
  // The 2027 official calendar (atppz PDF of 2026-11-03) names three January
  // events differently from the Player Zone calendar they were first entered
  // from, and neither name is in the catalogue, so the PDF sync created a
  // second tournament for each, in the same week as the first.
  {
    aliasSlug: 'san-diego-1',
    canonicalSlug: 'san-diego-ca-san-diego',
    reason:
      'The San Diego Open (ProTennisLive 2971; 2025, 2026 history) is "San Diego 1, CA" on the 2027 ' +
      'calendar, 18 January, because a second San Diego event ("San Diego 2, CA", 25 January) follows ' +
      'it. Both San Diego Open rows sat in the week of 18 January 2027.',
  },
  {
    aliasSlug: 'bengaluru',
    canonicalSlug: 'bengaluru-1-bengaluru',
    reason:
      'The Bengaluru Open (ProTennisLive 7808, week 1 every year) is "Bengaluru" on the 2027 calendar ' +
      'and "Bengaluru 1" on the 2026 one. Both rows sat in the week of 4 January 2027.',
  },
  {
    aliasSlug: 'tigre',
    canonicalSlug: 'tigre-1-tigre',
    reason:
      'The Challenger de Tigre is "Tigre" on the 2027 calendar (11 January) and "Tigre 1" on the 2026 ' +
      'one (ProTennisLive 9678). Both rows sat in the week of 11 January 2027. A second Tigre event ' +
      'that season would arrive as "Tigre 2" and stay separate.',
  },
  {
    aliasSlug: 'open-quimper-bretagne-occidentale',
    canonicalSlug: 'quimper-quimper',
    reason:
      'The 2023 Quimper Challenger 125 (24-29 January) under its sponsor name, posted on ' +
      'ProTennisLive under a second code (8003) beside the usual 6239; both sheets are the same ' +
      'event and carried identical cuts. quimper-quimper holds 2022-2027.',
  },
  {
    aliasSlug: 'pune-1',
    canonicalSlug: 'pune-pune',
    reason:
      'The Pune Challenger (history 2023-2026) is "Pune 1" on the 2027 official calendar (15 February) ' +
      'because a second Pune event ("Pune 2", 22 February) follows it, and the calendar sync created it ' +
      'as a separate tournament with no history. Merged by hand on 2026-12-12 so it keeps the cuts; ' +
      '"Pune 2" is a new event and stays separate.',
  },
  // Five more events the 2027 official calendar named differently from the
  // tournament that already carries their history (no shared code, so the
  // calendar sync created a second, history-less tournament for each). Each
  // sits within one week of its 2026 edition. Merged by hand on 2026-12-12.
  {
    aliasSlug: 'bucaramanga',
    canonicalSlug: 'bucaramanga-floridablanca-bucaramanga',
    reason: 'Bucaramanga Challenger 50: 22 March 2027, the same week as 23 March 2026.',
  },
  {
    aliasSlug: 'cherbourg-en-corentin',
    canonicalSlug: 'cherbourg-en-cotentin-cherbourg-en-cotentin',
    reason:
      'Cherbourg-en-Cotentin Challenger 75: the 2027 calendar misspells it "Corentin". 8 March 2027, ' +
      'the same week as 9 March 2026.',
  },
  {
    aliasSlug: 'santiago',
    canonicalSlug: 'santiago-challenger-santiago',
    reason: 'Santiago Challenger 75 (clay): 8 March 2027, the same week as 9 March 2026.',
  },
  {
    aliasSlug: 'madrid',
    canonicalSlug: 'madrid-challenger-madrid',
    reason:
      'Madrid Challenger (clay): 29 March 2027 as a Challenger 50, one week before 6 April 2026 (Challenger 75). ' +
      'Not the Mutua Madrid Open (mutua-madrid-open-madrid).',
  },
  {
    aliasSlug: 'santa-cruz-de-la-sierra-1',
    canonicalSlug: 'santa-cruz-de-la-sierra-santa-cruz-de-la-sierra',
    reason:
      'Santa Cruz de la Sierra Challenger 75 (clay): "Santa Cruz de la Sierra 1" on 5 April 2027, one week ' +
      'before 13 April 2026. The second event of the year is santa-cruz-de-la-sierra-2 and stays separate.',
  },
  {
    aliasSlug: 'bogota',
    canonicalSlug: 'bogota-los-lagartos',
    reason:
      'The November Bogotá Challenger 75 (week 48; 30 Nov 2026, 24 Nov 2025) is "Bogotá (Los Lagartos)" ' +
      'on the official calendar and plain "Bogota" in other sources. Both rows sat in the week of 30 ' +
      'November 2026 with the same cuts. The July event is a separate tournament (bogota-bogota, ' +
      'ProTennisLive 7389) and stays separate.',
  },
];
