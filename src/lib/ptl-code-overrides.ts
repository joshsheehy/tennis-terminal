// ProTennisLive codes for tournaments nothing else can resolve.
//
// WHY THIS FILE EXISTS
//
// The cut importer builds a PDF URL from a tournament's PTL code. It gets that
// code from three places, in order: the static catalogue in tournament-data.ts,
// an earlier season's row in the database (a code belongs to the tournament and
// never changes, so anything that has run before already has one), and this
// file.
//
// That covers everything except a tournament's first appearance. For those,
// every automatic route is closed:
//
//   - Probing the posting space does not scale. protennislive.com allows a
//     burst of about forty requests and then refuses; a 250-code scan on a
//     GitHub runner hit a two-hour job timeout without finishing.
//   - atptour.com puts the code in its own URLs
//     (/en/tournaments/durham/3099/overview) and would be a slug-to-code table
//     for the whole tour in one page — but it returns 403 to Railway, to the
//     sandbox and to GitHub runners alike. Measured, not assumed.
//   - The official calendar PDF, which we already parse daily, does not carry
//     codes at all.
//
// What does work is a search: `site:protennislive.com/posting/<year> "<event
// name>"` returns the posting URLs, and the code is in the path. The ATP's own
// score pages carry the same number. Both take one query per tournament, so a
// season's worth of new events is a few minutes of work, once.
//
// A code never changes, so recording it once is permanent — and from the
// following season the database lookup finds it without this file. Roughly
// fifteen entries a year, each of which stops being needed after one season.
//
// ADDING ONE
//
// Search for the event, take the number out of the posting URL, and confirm the
// PDF's own header names that tournament before trusting it — codes near each
// other are unrelated events. 3061 and 3063 sit between two Phan Thiet codes
// and are Cesenatico and Baton Rouge.
//
// Three responses tell you what you have:
//   404, 1245 bytes   no posting under this code
//   200, 2616 bytes   right code, but "Tournament Information Not Yet
//                     Available" — the sheet was never published
//   200, real size    a draw sheet

export type PtlCodeOverride = {
  code: string;
  /** Season the code was confirmed against a posting header. */
  confirmedFor: number;
  /** What the posting's own header says, so a wrong entry is obvious. */
  header: string;
};

export const PTL_CODE_OVERRIDES: Record<string, PtlCodeOverride> = {
  'phan-thiet-3': { code: '3137', confirmedFor: 2026, header: 'SPORT FESTIVAL CHALLENGER — Phan Thiet, Vietnam' },
  'phan-thiet-4': { code: '3139', confirmedFor: 2026, header: 'SPORT FESTIVAL CHALLENGER II — Phan Thiet, Vietnam' },
  'plovdiv-2': { code: '3169', confirmedFor: 2026, header: 'PLOVDIV CHALLENGER — Plovdiv, Bulgaria' },
  'plovdiv-3': { code: '3171', confirmedFor: 2026, header: 'PLOVDIV CHALLENGER 3 — Plovdiv, Bulgaria' },
  'plovdiv-4': { code: '3173', confirmedFor: 2026, header: 'PLOVDIV CHALLENGER 4 — Plovdiv, Bulgaria' },
  'san-diego-2': { code: '3175', confirmedFor: 2026, header: 'TENNIS WAREHOUSE OPEN — San Diego, CA, U.S.A.' },
  'kingston-1': { code: '3121', confirmedFor: 2026, header: 'Kingston Open 1 — Kingston, Jamaica' },
  'kingston-2': { code: '3129', confirmedFor: 2026, header: 'Kingston Open 2 — Kingston, Jamaica' },
  'roehampton-1': { code: '3123', confirmedFor: 2026, header: 'LEXUS ROEHAMPTON CHALLENGER — Roehampton, Great Britain' },
  'roehampton-2': { code: '3125', confirmedFor: 2026, header: 'LEXUS ROEHAMPTON CHALLENGER 2 — Roehampton, Great Britain' },
  samsun: { code: '3167', confirmedFor: 2026, header: 'Samsun Open — Samsun, Turkiye' },
  brownsburg: { code: '3131', confirmedFor: 2026, header: 'Indiana Hardcourt Championships — Brownsburg, IN, U.S.A.' },
  'chisinau-1': { code: '2993', confirmedFor: 2026, header: 'Moldova Open — Chisinau, Moldova' },
  cancun: { code: '3009', confirmedFor: 2026, header: 'Cancun Country Open — Cancun, Mexico' },
  'quebec-city': { code: '3103', confirmedFor: 2026, header: 'CHALLENGER BANQUE NATIONALE QUEBEC — Quebec City, Canada' },
  'santa-cruz-de-la-sierra-2': { code: '3143', confirmedFor: 2026, header: 'Bolivia Open Santa Cruz de la Sierra 2 — Santa Cruz de la Sierra, Bolivia' },
  sion: { code: '3133', confirmedFor: 2026, header: 'Sion, Switzerland' },
  // Late-2026 events, codes read from the ATP Challenger calendar (each link's
  // dates matched) and confirmed against the detail sheet's site block.
  ankara: { code: '3205', confirmedFor: 2026, header: 'Atak Pro Spor Kulübü — Ankara, Turkey' },
  'monastir-2': { code: '3161', confirmedFor: 2026, header: 'Holiday Village Skanes — Monastir, Tunisia (23–29 Nov)' },
  'san-salvador': { code: '3199', confirmedFor: 2026, header: 'Complejo Deportivo de Ciudad Merliot — San Salvador, El Salvador' },
  'bogota-los-lagartos': { code: '3041', confirmedFor: 2026, header: 'Club Los Lagartos — Bogota, Colombia' },
  'chisinau-2': { code: '3145', confirmedFor: 2026, header: 'National Tennis Center (NTC) — Chisinau, Moldova' },
  'soma-bay': { code: '3039', confirmedFor: 2026, header: 'S Tennis Academy — Somabay, Egypt (30 Nov–6 Dec)' },
  trnava: { code: '3177', confirmedFor: 2026, header: 'TC Empire Trnava — Trnava, Slovakia' },
  copenhagen: { code: '3179', confirmedFor: 2026, header: 'Kjøbenhavns Boldklub Tennis — Frederiksberg, Denmark' },
  'la-paz': { code: '3147', confirmedFor: 2026, header: 'Club de Tenis La Paz — La Paz, Bolivia' },
  'monastir-3': { code: '3163', confirmedFor: 2026, header: 'Holiday Village Skanes — Monastir, Tunisia (7–13 Dec)' },
  blumenau: { code: '3203', confirmedFor: 2026, header: 'Tabajara Tenis Clube — Blumenau, Brazil' },
  'la-paz-2': { code: '3196', confirmedFor: 2026, header: 'Club de Tenis La Paz — La Paz, Bolivia (14–20 Dec)' },
  'trnava-2': { code: '3201', confirmedFor: 2026, header: 'EMPIRE TRNAVA OPEN 2 — Trnava, Slovakia (07–13 Dec)' },
  guanzate: { code: '3193', confirmedFor: 2026, header: 'A-RETE PARK CHALLENGER — Guanzate, Italy (14–20 Dec)' },
  // 2027 first-season events, codes read from each one's atptour.com overview page.
  'soma-bay-1': { code: '3055', confirmedFor: 2027, header: 'Soma Bay Open — Soma Bay, Egypt (15–21 Feb); 2026 sheet confirmed, 2027 not posted yet' },
  'pune-2': { code: '3209', confirmedFor: 2027, header: 'Pune 2 — Pune, India (22–28 Feb); sheet not posted yet' },

  // NOT HERE ANY MORE: durham, centurion-3-centurion, centurion-4-centurion,
  // fujairah-1. All four looked like undiscovered codes — a code that resolved
  // but whose posting returned the 2616-byte "Tournament Information Not Yet
  // Available" placeholder — until the official ATP calendar confirmed all
  // four were cancelled outright. That's a fact about the tournament, not
  // about whether we know its code, so it belongs in cancelled-editions.ts:
  // status flips to 'not_held' and the whole event drops out of every query
  // that feeds this file, discovery, and the health check alike. Fujairah 1's
  // code (3067) is preserved there in a comment, since its entry list did
  // publish real acceptance data before the cancellation.
};

export function overrideCodeFor(slug: string): string | null {
  return PTL_CODE_OVERRIDES[slug]?.code ?? null;
}

/**
 * The rare tournament that was given a new code: the old one still serves its
 * earlier seasons and 404s after them. The catalogue carries the current code.
 *
 * Koblenz: 7652 has a 2025 sheet but no 2026 or 2027 posting; the 2026 and 2027
 * sheets (KOBLENZ TENNIS OPEN) are under 3077.
 * São Paulo: 2953 was the November 2024 Engie Open; the LA Open that took the
 * name in 2026 is 3071.
 * Soma Bay: two events. 3039 held November 2025 and February 2027's second week,
 * but January 2026 was the other one, 3055.
 */
const RETIRED_PTL_CODES: Record<string, { code: string; firstYear?: number; lastYear: number }> = {
  'koblenz-koblenz': { code: '7652', lastYear: 2025 },
  'sao-paulo-sao-paulo': { code: '2953', lastYear: 2025 },
  'soma-bay-soma-bay': { code: '3055', firstYear: 2026, lastYear: 2026 },
};

/** The code a tournament's postings were under in `year`, given its current one. */
export function ptlCodeForYear(slug: string, currentCode: string, year: number): string {
  const retired = RETIRED_PTL_CODES[slug];
  return retired && year >= (retired.firstYear ?? 0) && year <= retired.lastYear ? retired.code : currentCode;
}
