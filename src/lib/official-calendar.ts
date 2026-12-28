import slugify from 'slugify';
import { pool } from './db';
import { getAtpEditionYearForStartDate, getAtpWeekForSeason } from './atp-week';
import { ALL_EDITIONS } from './tournament-data';
import { TOURNAMENT_ALIASES } from './tournament-aliases';
import { calendarPublishedOn } from './calendar-pdf-discovery';
import { ensureLevelConfirmedColumn } from './level-confirmed-column';
import { ensureLivePins } from './live-pins';
import { ensureLiveCheckTables } from './live-check-store';
import { cityKey } from './live-levels';

const ALIAS_TO_CANONICAL = new Map(TOURNAMENT_ALIASES.map((a) => [a.aliasSlug, a.canonicalSlug]));

// Two start dates at least this far apart are two different events, never one
// event that moved between PDF revisions (those shift by a week at most).
export const DISTINCT_EVENT_MIN_DAYS = 14;

export function daysApart(a: string | Date, b: string | Date) {
  const toMs = (v: string | Date) => (v instanceof Date ? v.getTime() : new Date(`${String(v).slice(0, 10)}T00:00:00Z`).getTime());
  return Math.abs(toMs(a) - toMs(b)) / 86400000;
}

// Shared logic for importing official ATP challenger-calendar rows, used by
// /api/sync-official-calendar (server-side PDF parse) and
// /api/import-official-rows (rows parsed off-server, e.g. in CI where the
// PDF fetch/parse is cheap and reliable, then POSTed here for upserting).

export type OfficialCalendarRow = {
  name: string;
  city: string;
  country: string | null;
  week: number;
  startDate: string;
  level: string;
  surface: string;
  indoor: boolean;
  sourcePdfUrl: string;
};

export const COUNTRY_BY_ATP_CODE: Record<string, string> = {
  ARG: 'Argentina', AUS: 'Australia', AUT: 'Austria', BEL: 'Belgium', BIH: 'Bosnia and Herzegovina',
  BOL: 'Bolivia', BRA: 'Brazil', BRN: 'Bahrain', BUL: 'Bulgaria', CAN: 'Canada', CGO: 'Congo',
  CHI: 'Chile', CHN: 'China', CIV: "Côte d'Ivoire", COL: 'Colombia', CRO: 'Croatia',
  CYP: 'Cyprus', CZE: 'Czech Republic', DOM: 'Dominican Republic', ECU: 'Ecuador', EGY: 'Egypt',
  ESP: 'Spain', FIN: 'Finland', FRA: 'France', GBR: 'Great Britain', GER: 'Germany', GRE: 'Greece',
  HKG: 'Hong Kong', HUN: 'Hungary', INA: 'Indonesia', IND: 'India', IRL: 'Ireland', ISR: 'Israel',
  ITA: 'Italy', JAM: 'Jamaica', JPN: 'Japan', KAZ: 'Kazakhstan', KOR: 'South Korea',
  MDA: 'Moldova', MEX: 'Mexico', NCL: 'New Caledonia', NED: 'Netherlands', NOR: 'Norway',
  NZL: 'New Zealand', PAR: 'Paraguay', POL: 'Poland', POR: 'Portugal', ROU: 'Romania',
  RSA: 'South Africa', RWA: 'Rwanda', SMR: 'San Marino', SUI: 'Switzerland', SVK: 'Slovakia',
  THA: 'Thailand', TPE: 'Chinese Taipei', TUN: 'Tunisia', TUR: 'Turkey', UAE: 'United Arab Emirates',
  USA: 'United States', UZB: 'Uzbekistan', VIE: 'Vietnam',
  // A code missing here used to fall through as the raw code itself, and the
  // geocoder read it as something else: San Salvador "ESA" landed in Spain,
  // Lima "PER" in Pernambuco, Brazil, and Gaborone "BOT" got no pin at all.
  // These are the IOC codes the ATP uses -- several differ from ISO (DEN not
  // DNK, URU not URY, ESA not SLV, GER, SUI, NED, POR, RSA...).
  ALG: 'Algeria', ARM: 'Armenia', AZE: 'Azerbaijan', BAH: 'Bahamas', BAN: 'Bangladesh',
  BAR: 'Barbados', BDI: 'Burundi', BEN: 'Benin', BLR: 'Belarus', BOT: 'Botswana',
  BUR: 'Burkina Faso', CMR: 'Cameroon', COD: 'DR Congo', CRC: 'Costa Rica', CUB: 'Cuba',
  DEN: 'Denmark', ESA: 'El Salvador', EST: 'Estonia', GAB: 'Gabon', GEO: 'Georgia',
  GHA: 'Ghana', GUA: 'Guatemala', HON: 'Honduras', ISL: 'Iceland', JOR: 'Jordan',
  KEN: 'Kenya', KGZ: 'Kyrgyzstan', KSA: 'Saudi Arabia', KUW: 'Kuwait', LAT: 'Latvia',
  LBN: 'Lebanon', LIE: 'Liechtenstein', LTU: 'Lithuania', LUX: 'Luxembourg', MAC: 'Macau',
  MAD: 'Madagascar', MAR: 'Morocco', MAS: 'Malaysia', MDV: 'Maldives', MKD: 'North Macedonia',
  MLT: 'Malta', MNE: 'Montenegro', MON: 'Monaco', MRI: 'Mauritius', NAM: 'Namibia',
  NCA: 'Nicaragua', NGR: 'Nigeria', OMA: 'Oman', PAK: 'Pakistan', PAN: 'Panama', PER: 'Peru',
  PHI: 'Philippines', PUR: 'Puerto Rico', QAT: 'Qatar', RUS: 'Russia', SEN: 'Senegal',
  SGP: 'Singapore', SLO: 'Slovenia', SRB: 'Serbia', SRI: 'Sri Lanka', SWE: 'Sweden',
  SYR: 'Syria', TOG: 'Togo', TTO: 'Trinidad and Tobago', UGA: 'Uganda', UKR: 'Ukraine',
  URU: 'Uruguay', VEN: 'Venezuela', ZAM: 'Zambia', ZIM: 'Zimbabwe',
};

export function normalizeKey(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

export function cleanName(value: string) {
  return value
    .replace(/[•†‡*]+/g, '')
    .replace(/^#+\s*/, '')
    .replace(/^[-*]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function deriveCity(name: string) {
  return cleanName(name).replace(/\s*\([^)]*\)/g, '').replace(/,\s*[A-Z]{2}$/g, '').trim();
}

export function fallbackSlugFor(name: string, city: string) {
  const base = deriveCity(name) || city || name;
  return slugify(base, { lower: true, strict: true, trim: true });
}

export function normalizeSurface(code: string) {
  const normalized = code.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (normalized === 'IH') return { surface: 'Indoor Hard', indoor: true };
  if (normalized === 'H') return { surface: 'Hard', indoor: false };
  if (normalized === 'C' || normalized === 'CL') return { surface: 'Clay', indoor: false };
  if (normalized === 'IC' || normalized === 'ICL') return { surface: 'Clay', indoor: true };
  if (normalized === 'G') return { surface: 'Grass', indoor: false };
  return { surface: 'Hard', indoor: false };
}

export function findCanonical(name: string, city: string, editionYear: number) {
  const nameKey = normalizeKey(name);
  const cityKey = normalizeKey(city);
  return (
    ALL_EDITIONS.find((entry) => entry.edition.year === editionYear && normalizeKey(entry.tournament.name) === nameKey) ??
    ALL_EDITIONS.find(
      (entry) =>
        entry.edition.year === editionYear &&
        entry.edition.level.toLowerCase().includes('challenger') &&
        normalizeKey(entry.tournament.city) === cityKey &&
        (normalizeKey(entry.tournament.name) === cityKey || normalizeKey(entry.tournament.name).startsWith(cityKey)) &&
        // The INCOMING name must also be city-only-ish, not just the catalogue
        // entry's. Without this, a city hosting two Challengers in the same
        // year — "Santa Cruz de la Sierra" (catalogue, name === city) and
        // "Santa Cruz de la Sierra 2" (a second, uncatalogued event) — had the
        // "2" silently dropped: this branch matched on city alone and
        // resolved to the WRONG tournament_id, overwriting that other
        // event's real date with the incoming one's. Caught 2026-10-13 when
        // registering Santa Cruz de la Sierra 2's PTL code corrupted the
        // April Bolivia Open's 2026 edition.
        (nameKey === cityKey || nameKey.startsWith(cityKey))
    ) ??
    ALL_EDITIONS.find((entry) => normalizeKey(entry.tournament.name) === nameKey)
  );
}

// A tournament can hold only one edition per season ((tournament_id, year) is
// unique), but the official calendar has several cities hosting two separate
// Challengers in one season under the same catalogue name: Soma Bay (19 Jan
// and 30 Nov 2026), Bogotá (6 Jul and 30 Nov), Porto, Genoa, Istanbul,
// Alicante, Guangzhou, Buenos Aires. Both rows resolved to the same slug, so
// every night the later one overwrote the earlier one's date -- the earlier
// event disappeared from the schedule while still holding its cuts.
//
// So: if the slug's edition for this season is a different event (14+ days
// away), this row gets its own tournament. Which event keeps the main slug:
// the one matching the static catalogue's date when the catalogue has one
// (import-calendars rewrites that date every night, so fighting it would
// flip-flop), otherwise the earlier one. Rows arrive in date order, so the
// earlier event reclaims the main slug and the later one then moves aside.
async function slugForDistinctEvent(
  primarySlug: string,
  row: OfficialCalendarRow,
  editionYear: number,
  catalogueDate: string | null
): Promise<string> {
  const ownSlug = slugify(row.name, { lower: true, strict: true, trim: true });
  const candidates = Array.from(
    new Set([primarySlug, ownSlug, `${primarySlug}-2`, `${primarySlug}-3`, `${primarySlug}-4`].filter(Boolean))
  );
  for (const candidate of candidates) {
    if (candidate === primarySlug && catalogueDate) {
      if (daysApart(catalogueDate, row.startDate) < DISTINCT_EVENT_MIN_DAYS) return candidate;
      continue;
    }
    const existing = await pool.query<{ start_date: string | null }>(
      `select te.start_date::text as start_date
       from tournament_editions te
       join tournaments t on t.id = te.tournament_id
       where t.slug = $1 and te.year = $2`,
      [candidate, editionYear]
    );
    const existingDate = existing.rows[0]?.start_date;
    if (!existingDate) return candidate;
    if (daysApart(existingDate, row.startDate) < DISTINCT_EVENT_MIN_DAYS) return candidate;
    // The main slug currently holds a LATER event than this one: this one is
    // the first of the pair, so it takes the main slug back.
    if (candidate === primarySlug && !catalogueDate && row.startDate < existingDate) {
      return candidate;
    }
  }
  return candidates[candidates.length - 1];
}

async function liveEditionFor(row: OfficialCalendarRow, editionYear: number): Promise<string | null> {
  await ensureLivePins();
  const { rows } = await pool.query<{ slug: string; city: string; startDate: string; oldDate: string | null }>(
    `select t.slug, t.city, te.start_date::text as "startDate", te.live_old_date::text as "oldDate"
     from tournament_editions te join tournaments t on t.id = te.tournament_id
     where te.year = $1 and te.live_event_id is not null
       and (abs(te.start_date - $2::date) <= 3 or abs(te.live_old_date - $2::date) <= 3)`,
    [editionYear, row.startDate]
  );
  const place = (v: string) => cityKey(v);
  const wanted = place(row.city || row.name);
  const near = (r: { startDate: string; oldDate: string | null }) =>
    Math.min(daysApart(r.startDate, row.startDate), r.oldDate ? daysApart(r.oldDate, row.startDate) : Infinity);
  return rows.filter((r) => place(r.city) === wanted).sort((a, b) => near(a) - near(b))[0]?.slug ?? null;
}

/** How long the live calendar check can be silent before a newer PDF may correct what it pinned. */
export const LIVE_STALE_DAYS = 3;

// ATP's website outranks the PDF only while it is being read. If the daily check stops, a PDF published
// after the last complete read is the newer word; an older one still is not.
export async function livePinsAreStale(sourcePdfUrl: string): Promise<boolean> {
  const published = calendarPublishedOn(sourcePdfUrl);
  if (!published) return false;
  await ensureLiveCheckTables();
  const { rows } = await pool.query<{ stale: boolean | null }>(
    `select max(run_at)::date < current_date - $2::int and $1::date > max(run_at)::date as stale
     from live_calendar_runs where calendar = 'challenger' and complete`,
    [published, LIVE_STALE_DAYS]
  );
  return rows[0]?.stale === true;
}

export async function upsertOfficialRow(row: OfficialCalendarRow, requestedYear: number, dryRun: boolean) {
  const editionYear = getAtpEditionYearForStartDate(row.startDate, requestedYear);
  const week = getAtpWeekForSeason(row.startDate, editionYear) ?? row.week;
  const canonical = findCanonical(row.name, row.city, editionYear);
  const name = canonical?.tournament.name ?? row.name;
  const city = canonical?.tournament.city ?? row.city;
  const country = canonical?.tournament.country ?? row.country;
  const resolvedSlug = canonical?.tournament.slug ?? fallbackSlugFor(name, city);
  // Write straight to the canonical row of a known alias. Writing the alias
  // slug and leaving resolve-tournament-aliases to merge it back later meant
  // the same four tournaments were deleted and re-created every single night.
  const aliasedSlug = ALIAS_TO_CANONICAL.get(resolvedSlug) ?? resolvedSlug;
  const catalogueDate =
    canonical && canonical.edition.year === editionYear && ALIAS_TO_CANONICAL.get(resolvedSlug) == null
      ? canonical.edition.start_date
      : null;
  // An event ATP's website has confirmed, moved, added or cancelled keeps its tournament, even when this
  // file still has the old date or another name for it. Choosing by date alone would make a second copy.
  const live = await liveEditionFor(row, editionYear);
  const slug = live ?? (await slugForDistinctEvent(aliasedSlug, row, editionYear, catalogueDate));
  const isPrimarySlug = slug === aliasedSlug;
  const code = isPrimarySlug ? canonical?.edition.protennislive_code ?? null : null;
  const sourceUrl = code ? `${row.sourcePdfUrl} | https://www.protennislive.com/posting/${editionYear}/${code}/` : row.sourcePdfUrl;

  // dryRun result carries isNew=null (we don't touch the DB to check).
  const result = { slug, name, city, country, year: editionYear, week, startDate: row.startDate, level: row.level, surface: row.surface, sourceUrl, hasProTennisLiveCode: Boolean(code), isNew: null as boolean | null };
  if (dryRun) return result;

  await ensureLevelConfirmedColumn();
  const stale = await livePinsAreStale(row.sourcePdfUrl);

  const tournamentResult = await pool.query<{ id: string }>(
    `insert into tournaments (slug, name, city, country, updated_at)
     values ($1, $2, $3, $4, now())
     on conflict (slug) do update set
       -- A row that reached this tournament through an alias carries the
       -- alias's name and city ("San Diego 1, CA" / "San Diego 1" for the San
       -- Diego Open). The canonical row is the trusted one, so it keeps its own.
       name = case when $5 then tournaments.name else excluded.name end,
       city = case when $5 then tournaments.city else excluded.city end,
       country = excluded.country,
       -- A country stored as a bare 3-letter code was geocoded against that
       -- code (San Salvador "ESA" -> Spain). When it gets corrected, drop the
       -- pin so the nightly geocode step places it again with the real
       -- country; the geocoder only ever fills coordinates that are missing.
       latitude = case
         when tournaments.country ~ '^[A-Z]{3}$' and tournaments.country is distinct from excluded.country
           then null else tournaments.latitude end,
       longitude = case
         when tournaments.country ~ '^[A-Z]{3}$' and tournaments.country is distinct from excluded.country
           then null else tournaments.longitude end,
       updated_at = now()
     returning id`,
    // A second same-season event keeps its own calendar name ("Bogotá (Los
    // Lagartos)", "Soma Bay") rather than the catalogue name of the first.
    [slug, isPrimarySlug ? name : row.name, city, country, Boolean(live) || (isPrimarySlug && !canonical && aliasedSlug !== resolvedSlug)]
  );

  // RETURNING (xmax = 0) distinguishes a fresh INSERT (xmax = 0) from an
  // ON CONFLICT UPDATE (xmax != 0), so callers can report exactly which
  // tournaments were newly discovered vs merely refreshed.
  const editionResult = await pool.query<{ inserted: boolean }>(
    `insert into tournament_editions (
       tournament_id, year, week, start_date, end_date, level, surface,
       indoor, source, source_url, status, updated_at
     ) values ($1, $2, $3, $4, null, $5, $6, $7, 'atp_official_calendar_pdf', $8, 'held', now())
     on conflict (tournament_id, year) do update set
       week = excluded.week,
       start_date = excluded.start_date,
       -- A level seen on ATP's live calendar holds against any file published
       -- on or before the day it was last seen there (see live-levels.ts).
       level = case
         when tournament_editions.level_confirmed_on is not null
              and ($9::date is null or $9::date <= tournament_editions.level_confirmed_on)
           then tournament_editions.level
         else excluded.level
       end,
       surface = excluded.surface,
       indoor = excluded.indoor,
       source = excluded.source,
       -- Never drop a ProTennisLive code that is already on the row.
       --
       -- The code here comes only from the static catalogue, matched by name
       -- and city for this exact year, so a tournament that is not in that file
       -- gets none — 103 of the 260 rows in the 2026 calendar. Code discovery
       -- fills those in by writing the posting URL to source_url, and this
       -- upsert then overwrote it with a code-less calendar URL the next
       -- morning. Every discovered code was erased within a day, which is why
       -- the cut importer could never build a URL for those events no matter
       -- how often they were rediscovered.
       --
       -- The posting URL is carried forward alongside the fresh calendar URL;
       -- readers recover the code by regex and do not care about the order.
       --
       -- The \d here MUST be \\d: this whole query is a JS template literal,
       -- and an unrecognized escape like a single \d silently drops the
       -- backslash at parse time, so a single backslash sends Postgres the
       -- pattern /posting/d+/d+/ -- matches nothing, ever. That turned this
       -- guard into a no-op: every case fell through to the plain overwrite
       -- below, for as long as this existed.
       source_url = case
         when excluded.source_url ~ '/posting/\\d+/\\d+/' then excluded.source_url
         when tournament_editions.source_url ~ '/posting/\\d+/\\d+/'
           then excluded.source_url || ' | ' ||
                (regexp_match(tournament_editions.source_url, '(https?://[^ |]*/posting/\\d+/\\d+/)'))[1]
         else excluded.source_url
       end,
       status = 'held',
       live_level = case when $10 then null else tournament_editions.live_level end,
       live_start_date = case when $10 then null else tournament_editions.live_start_date end,
       live_week = case when $10 then null else tournament_editions.live_week end,
       live_status = case when $10 then null else tournament_editions.live_status end,
       updated_at = now()
     returning (xmax = 0) as inserted`,
    [tournamentResult.rows[0].id, editionYear, week, row.startDate, row.level, row.surface, row.indoor, sourceUrl, calendarPublishedOn(row.sourcePdfUrl), stale]
  );

  return { ...result, isNew: editionResult.rows[0]?.inserted ?? false };
}
