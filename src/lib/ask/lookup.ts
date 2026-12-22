// The Ask connector's data tools. Every number comes from the same queries and
// display rules tenniscuts.com uses, so an answer here matches the site:
//   - schedule/dedup:        getScheduleForYear (src/lib/db.ts) — the Cuts page
//   - one tournament:        getTournamentDetailRowsBySlug — the tournament page
//   - headline cut per draw: the tournament page's trend-chart rule
//   - entry chances, calendar and deadlines live in planner.ts (entryCheck)
// Import this module only after ./env.ts has run.

import { afterAltsRank } from '../trend-cut';
import {
  getCutoffSnapshotsForEditionIds,
  getScheduleForYear,
  getTournamentDetailRowsBySlug,
  pool,
} from '../db';
import { searchTournamentEditions } from '../tournament-search';
import { CURRENT_SEASON, AVAILABLE_SEASONS } from '../seasons';
import type { CutoffSnapshot } from '../types';

export const SITE = 'https://tenniscuts.com';
export type EventType = 'singles' | 'doubles';
export type DrawType = 'main' | 'qualifying';

/** pg returns `date` columns as Date objects (UTC midnight, since env.ts sets TZ=UTC). */
export function ymd(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

const pageUrl = (slug: string, year?: number) =>
  `${SITE}/tournaments/${slug}${year ? `?year=${year}` : ''}`;

const isGrandSlam = (level: string) => level.toLowerCase().startsWith('grand slam');
const isChallenger = (level: string) => level.toLowerCase().startsWith('challenger');
const isItf = (level: string) => level.toLowerCase().startsWith('itf');

/** "ATP 250" matches exactly; "Challenger" matches every Challenger tier; "ITF" every ITF tier. */
export function levelMatches(level: string, wanted: string[] | undefined): boolean {
  if (!wanted?.length) return true;
  const l = level.toLowerCase().trim();
  return wanted.some((w) => {
    const q = w.toLowerCase().trim();
    return l === q || l.startsWith(q + ' ');
  });
}

function sourcePdf(c: CutoffSnapshot): string | null {
  return (c.source_notes ?? '').match(/https:\/\/[^\s|]+\.pdf/i)?.[0] ?? null;
}

/** What the definition of the number is, so answers can say so. */
function cutBasis(level: string, event: EventType): string {
  if (isGrandSlam(level)) return 'ATP official cut-off at the entry deadline';
  if (isItf(level)) return 'ITF strength sheet (ranking that got in; may be an ITF World Ranking)';
  if (isChallenger(level) && event === 'doubles') return 'advance-entry team cut (combined ranking)';
  if (event === 'doubles') return 'combined team ranking, in-draw last direct acceptance';
  return 'last direct acceptance on the official draw sheet (after alternates when recorded)';
}

export type DrawCut = {
  event: EventType;
  draw: DrawType;
  /** The number the site headlines. Lower number = harder to get in. */
  cut: number | null;
  status: 'cut' | 'draw_not_full' | 'not_on_record';
  direct_acceptance: number | null;
  after_alternates: number | null;
  doubles_onsite: number | null;
  alternates_in: number;
  lucky_losers: number;
  byes: number;
  basis: string;
  source_pdf: string | null;
  note?: string;
};

/** Same precedence as the tournament page: tombstone -> not on record; byes w/o rank -> draw not full. */
export function headlineCut(c: CutoffSnapshot, level: string): DrawCut {
  const tomb = c.source_notes === 'PDF_NOT_FOUND' && (c.byes_count ?? 0) === 0;
  const cut = tomb
    ? null
    : c.event_type === 'doubles'
      ? c.challenger_doubles_advanced_cut_rank ?? c.last_alternate_rank ?? c.last_direct_acceptance_rank
      : c.last_alternate_rank ?? c.last_direct_acceptance_rank;
  const byes = c.byes_count ?? 0;
  const status: DrawCut['status'] = cut != null ? 'cut' : !tomb && byes > 0 ? 'draw_not_full' : 'not_on_record';
  const out: DrawCut = {
    event: c.event_type,
    draw: c.draw_type,
    cut,
    status,
    direct_acceptance: c.last_direct_acceptance_rank,
    after_alternates: afterAltsRank(c),
    doubles_onsite: c.challenger_doubles_onsite_cut_rank,
    alternates_in: c.alternate_entries_count ?? 0,
    lucky_losers: c.lucky_loser_count ?? 0,
    byes,
    basis: cutBasis(level, c.event_type),
    source_pdf: tomb ? null : sourcePdf(c),
  };
  if (isItf(level) && cut == null) {
    const n = c.source_notes ?? '';
    if (n.includes('draw was not full')) out.note = 'Draw not full';
    else if (n.includes('unranked')) out.note = 'Unranked players got in';
    else if (n.includes('national ranking')) out.note = 'Got in on national ranking';
  }
  return out;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

// ---------------------------------------------------------------------------

/** Lowercase, accents and punctuation stripped: "Chișinău" -> "chisinau", "Monte-Carlo" -> "montecarlo". */
export function searchKey(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

type EditionHit = { slug: string; year: number; name: string; city: string; country: string | null; level: string; start: string };

/** Accent- and punctuation-insensitive name/city match (the site's own search is a plain ILIKE). */
async function fuzzyEditionSearch(query: string): Promise<EditionHit[]> {
  const key = searchKey(query);
  if (key.length < 3) return [];
  const { rows } = await pool.query<EditionHit>(
    `select t.slug, te.year, t.name, t.city, t.country, te.level, to_char(te.start_date, 'YYYY-MM-DD') as start
       from tournament_editions te join tournaments t on t.id = te.tournament_id
      where te.status = 'held' and te.year >= $1`,
    [Math.min(...AVAILABLE_SEASONS)]
  );
  return rows
    .filter((r) => searchKey(r.name).includes(key) || searchKey(r.city).includes(key))
    .sort((a, b) => Math.abs(Date.parse(a.start) - Date.now()) - Math.abs(Date.parse(b.start) - Date.now()))
    .slice(0, 40);
}

export async function searchTournaments(query: string) {
  // Both, merged: a plain hit ("Chisinau 2") must not hide an accented one ("Chișinău").
  const [exact, fuzzy] = await Promise.all([searchTournamentEditions(query), fuzzyEditionSearch(query)]);
  const seen = new Set<string>();
  const rows: EditionHit[] = [...exact, ...fuzzy].filter((r) => {
    const k = `${r.slug}:${r.year}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const bySlug = new Map<string, { slug: string; name: string; city: string; country: string | null; editions: { year: number; level: string; start: string }[]; page_url: string }>();
  for (const r of rows) {
    const e = bySlug.get(r.slug) ?? { slug: r.slug, name: r.name, city: r.city, country: r.country, editions: [], page_url: pageUrl(r.slug) };
    e.editions.push({ year: r.year, level: r.level, start: r.start });
    bySlug.set(r.slug, e);
  }
  return { matches: [...bySlug.values()] };
}

export async function tournamentCuts(slug: string) {
  const rows = await getTournamentDetailRowsBySlug(slug, AVAILABLE_SEASONS.length, 9999);
  if (!rows.length) return { error: `No tournament with slug "${slug}". Use search_tournaments first.` };
  return {
    tournament: { slug, name: rows[0].edition.name, city: rows[0].edition.city, country: rows[0].edition.country, page_url: pageUrl(slug) },
    seasons: rows.map(({ edition, cutoffs }) => ({
      year: edition.year,
      level: edition.level,
      surface: edition.surface,
      indoor: edition.indoor,
      start_date: ymd(edition.start_date),
      status: edition.status,
      page_url: pageUrl(slug, edition.year),
      draws: cutoffs.map((c) => headlineCut(c, edition.level)),
    })),
  };
}

/** Draws an event of this level actually holds (the tournament page's expectedDrawsForLevel, plus ITF). */
export function levelHasDraw(level: string, event: EventType, draw: DrawType): boolean {
  if (level === 'Grand Slam Qualifying') return event === 'singles' && draw === 'qualifying';
  if (level === 'Grand Slam') return draw === 'main';
  if (isItf(level)) return event === 'singles';
  if (event === 'doubles' && draw === 'qualifying') return level === 'ATP 500';
  return true;
}

export async function cutsByLevel(args: { year: number; levels: string[]; event: EventType; draw: DrawType; surface?: string }) {
  const schedule = (await getScheduleForYear(args.year)).filter(
    (r) =>
      levelMatches(r.level, args.levels) &&
      levelHasDraw(r.level, args.event, args.draw) &&
      (!args.surface || r.surface.toLowerCase().includes(args.surface.toLowerCase()))
  );
  const cutoffs = await getCutoffSnapshotsForEditionIds(schedule.map((r) => r.edition_id));
  const byEdition = new Map<string, CutoffSnapshot>();
  for (const c of cutoffs) if (c.event_type === args.event && c.draw_type === args.draw) byEdition.set(c.tournament_edition_id, c);

  const events = schedule.map((r) => {
    const c = byEdition.get(r.edition_id);
    const d = c ? headlineCut(c, r.level) : null;
    return {
      name: r.name, city: r.city, country: r.country, level: r.level, surface: r.surface,
      start_date: ymd(r.start_date), week: r.week,
      cut: d?.cut ?? null, status: d?.status ?? 'not_imported', direct_acceptance: d?.direct_acceptance ?? null,
      alternates_in: d?.alternates_in ?? 0, byes: d?.byes ?? 0, note: d?.note,
      page_url: pageUrl(r.slug, r.year),
    };
  });
  const withCut = events.filter((e) => e.cut != null).sort((a, b) => (a.cut as number) - (b.cut as number));
  const cuts = withCut.map((e) => e.cut as number);
  return {
    year: args.year, levels: args.levels, event: args.event, draw: args.draw, surface: args.surface ?? 'any',
    reading_guide: 'Lower number = harder to get in. "toughest" is the lowest number, "easiest" the highest. draw_not_full means anyone who entered got in.',
    events_in_calendar: events.length,
    events_with_cut: withCut.length,
    draws_not_full: events.filter((e) => e.status === 'draw_not_full').length,
    no_data: events.filter((e) => e.status === 'not_on_record' || e.status === 'not_imported').length,
    toughest: withCut[0] ?? null,
    easiest: withCut[withCut.length - 1] ?? null,
    median_cut: median(cuts),
    events: [...withCut, ...events.filter((e) => e.cut == null)],
  };
}

export const CONTEXT = { CURRENT_SEASON, AVAILABLE_SEASONS };
