// Personal schedule planner: reads a player's points book (data/<player>/), the site's calendar, cuts,
// past cuts and deadlines, and builds a year that is realistic for a player at that ranking.
// Singles and doubles are both modelled; most events earn points in both. Import after ./env.ts.

import { getAtpSeasonStartDateUtc } from '../atp-week';
import { CURRENT_SEASON } from '../seasons';
import fs from 'node:fs';
import path from 'node:path';
import { getScheduleForYear, pool } from '../db';
import { deadlinesForEdition } from '../entry-deadlines';
import { mainDrawCut } from '../swing-rank-check';
import { loadReferenceCutoffs } from '../swings-page-data';
import { knownTier, tierVerified } from './points';
import {
  addDays, bestRank, teamRanking, daysBetween, dataDir, evalEvent, expiryByMonth, haversineKm, loadProfile, mondayOf, pointsAt, anchoredRank, regionOf,
  simulate, solve, toMs, valuePerPoint, type Cand, type CutBelief, type EventEval, type EventInputs, type NewResult,
  type PlannedForSim, type Profile, type SolveParams,
} from './model';
import { mainOrQualifying, doublesMainOrQualifying, matchesShow, nextDeadline, track, verdictFromRecord, type Show } from './entry-filter';
import { levelMatches, SITE, ymd } from './lookup';

export type Focus = 'balanced' | 'singles' | 'doubles';
export type Style = 'balanced' | 'low_travel' | 'max_points';

export type PlanArgs = {
  player?: string;
  from?: string; // first week to plan, default first Monday of 2027
  to?: string; // default 2027-12-31
  levels?: string[]; // default Challenger + ATP tour levels
  focus?: Focus;
  style?: Style;
  max_events?: number;
  max_run_weeks?: number;
  max_leg_km?: number; // longest hop between consecutive weeks
  travel_cost_per_1000km?: number;
  event_cost?: number;
  surfaces?: string[]; // e.g. ["Hard","Clay"] (matches indoor variants too)
  include_countries?: string[];
  exclude_countries?: string[];
  max_distance_from_home_km?: number;
  home?: { lat: number; lon: number; label?: string };
  partner_rank?: number; // partner's best ranking (singles or doubles); default: same as the player's own
  today?: string;
};

const DEFAULT_HOME = { lat: 32.7767, lon: -96.797, label: 'Dallas, TX (assumed home base)' };
const TOUR_LEVELS = ['Challenger', 'ATP 250', 'ATP 500', 'ATP 1000'];
/**
 * ATP-tour events only make sense for a player near direct-entry range (their expected points come from players who
 * got in at a much better ranking), so by default they are left out unless singles <= 300 or doubles <= 120.
 */
function defaultLevelsFor(a: PlanArgs): string[] {
  try {
    const p = loadProfile(a.player ?? 'josh');
    return p.singles.rank <= 300 || p.doubles.rank <= 120 ? TOUR_LEVELS : ['Challenger'];
  } catch {
    return ['Challenger'];
  }
}
// Costs are in "points": a Challenger doubles event is worth about 15-20 points at this level, so a
// 1,000 km flight at 2.0 is roughly an eighth of an event's value, and changing continent costs about half an event.
const PRESETS: Record<Style, { travel: number; event: number; leg: number; afterRest: number; region: number; away: number; runBonus: number }> = {
  balanced: { travel: 2.0, event: 3, leg: 5500, afterRest: 9000, region: 8, away: 3, runBonus: 0 },
  low_travel: { travel: 4.0, event: 4, leg: 3500, afterRest: 6500, region: 18, away: 5, runBonus: -1 },
  max_points: { travel: 0.8, event: 1.5, leg: 9000, afterRest: 15000, region: 3, away: 1, runBonus: 1 },
};

// ------------------------------------------------------------------ benchmark (2025, by ranking band)
type Band = { band: string; players: number; events_median: number; events_p25: number; events_p75: number; longest_consecutive_run_median: number; longest_consecutive_run_p75: number };
function benchmarkFor(tour: 'singles' | 'doubles', rank: number): Band | null {
  const file = path.join(dataDir, 'benchmark_2025.json');
  if (!fs.existsSync(file)) return null;
  const b = JSON.parse(fs.readFileSync(file, 'utf8')) as { singles_by_rank_band: Band[]; doubles_by_rank_band: Band[] };
  const list = tour === 'singles' ? b.singles_by_rank_band : b.doubles_by_rank_band;
  const hit = list.find((x) => {
    const [lo, hi] = x.band.split('-').map(Number);
    return rank >= lo && rank <= hi;
  });
  return hit ?? (rank < Number(list[0].band.split('-')[0]) ? list[0] : list[list.length - 1]);
}

// ------------------------------------------------------------------ events
type PlanEvent = {
  id: number;
  slug: string;
  name: string;
  city: string;
  country: string | null;
  level: string;
  surface: string;
  indoor: boolean | null;
  start: string;
  monday: string;
  weekIdx: number;
  lat: number;
  lon: number;
  inputs: EventInputs;
  refYear: number | null;
  deadlines: { draw: string; date: string; time: string; atIso: string }[];
  url: string;
  /** true = next season's calendar isn't published yet; this is last season's event moved 52 weeks. */
  projected: boolean;
  region: string;
  /** Real cuts by season. */
  history: Record<number, SeasonCuts>;
  /** false when the tournament has no coordinates (lookups only; the planner needs them). */
  located: boolean;
};

const fromReference = (cut: number | null | undefined, year: number | null, open?: boolean): CutBelief | null =>
  open ? { mean: 99999, sd: 1, open: true, source: `${year ?? 'last'}: draw not full` } : cut != null ? { mean: cut, sd: Math.max(10, cut * 0.18), source: `${year} cut ${cut}` } : null;

type SeasonCuts = { singles_main?: number; singles_qualifying?: number; doubles?: number; doubles_qualifying?: number };
type CutHistory = { sm: number[]; sq: number[]; dm: number[]; years: number[]; byYear: Record<number, SeasonCuts> };

/** Cuts for the last three seasons plus this one (an event already played has its real cut), for a steadier belief than last year alone. */
async function loadCutHistory(slugs: string[], y1: number): Promise<Map<string, CutHistory>> {
  const out = new Map<string, CutHistory>();
  if (!slugs.length) return out;
  const { rows } = await pool.query(
    `select t.slug, te.year, cs.event_type, cs.draw_type,
            cs.last_direct_acceptance_rank as direct, cs.last_alternate_rank as alt, cs.challenger_doubles_advanced_cut_rank as adv
       from cutoff_snapshots cs
       join tournament_editions te on te.id = cs.tournament_edition_id
       join tournaments t on t.id = te.tournament_id
      where t.slug = any($1::text[]) and te.status = 'held' and te.year between $2 and $3
      order by te.year`,
    [slugs, y1 - 5, y1]
  );
  for (const r of rows) {
    const h: CutHistory = out.get(r.slug) ?? { sm: [], sq: [], dm: [], years: [], byYear: {} };
    const season = (h.byYear[r.year] ??= {});
    // five seasons are kept for "would have got in N of the last 5 years"; the odds model keeps its own last four
    const recent = r.year >= y1 - 3;
    if (r.event_type === 'singles' && r.draw_type === 'main') {
      const v = Math.max(r.direct ?? 0, r.alt ?? 0);
      if (v > 0) { if (recent) { h.sm.push(v); h.years.push(r.year); } season.singles_main = v; }
    } else if (r.event_type === 'singles' && r.draw_type === 'qualifying' && r.direct != null) {
      if (recent) h.sq.push(r.direct);
      season.singles_qualifying = r.direct;
    }
    else if (r.event_type === 'doubles' && r.draw_type === 'main') {
      const v = r.adv ?? r.alt ?? r.direct;
      if (v != null) { if (recent) h.dm.push(v); season.doubles = v; }
    } else if (r.event_type === 'doubles' && r.draw_type === 'qualifying') {
      const v = r.adv ?? r.alt ?? r.direct;
      if (v != null) season.doubles_qualifying = v;
    }
    out.set(r.slug, h);
  }
  return out;
}

/** Median of past cuts; the spread between seasons is the uncertainty (at least 18%, at most 50% of the median). */
function fromHistory(values: number[]): CutBelief | null {
  if (values.length < 2) return null;
  const s = [...values].sort((a, b) => a - b);
  const mean = s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
  const sd = Math.min(0.5 * mean, Math.max(0.18 * mean, (s[s.length - 1] - s[0]) / 2));
  return { mean, sd, source: `median of last ${s.length} seasons' cuts (${values.join(', ')})` };
}

type LoadStats = { considered: number; projectedFromLastYear: number; noCutData: number; noCoordinates: number; unknownLevel: number; deadlinePassed: number; filteredOut: number };

const words = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Every word asked for starts a word of the tournament's name, city or slug. */
export function namesTournament(query: string, t: { name: string; city?: string | null; slug: string }): boolean {
  const have = words(`${t.name} ${t.city ?? ''} ${t.slug}`);
  const asked = words(query);
  return asked.length > 0 && asked.every((w) => have.some((h) => h.startsWith(w)));
}

async function loadEvents(a: Required<Pick<PlanArgs, 'from' | 'to' | 'today'>> & PlanArgs & { tournament?: string }, weeks: string[], lookup = false): Promise<{ events: PlanEvent[]; stats: LoadStats }> {
  const stats: LoadStats = { considered: 0, projectedFromLastYear: 0, noCutData: 0, noCoordinates: 0, unknownLevel: 0, deadlinePassed: 0, filteredOut: 0 };
  const y0 = Number(a.from.slice(0, 4));
  const y1 = Number(a.to.slice(0, 4));
  const levels = a.levels?.length ? a.levels : defaultLevelsFor(a);
  const home = a.home ?? DEFAULT_HOME;
  // a tournament asked for by name is found at any level
  const wanted = (r: { level: string; name: string; city?: string | null; slug: string }) => (a.tournament ? namesTournament(a.tournament, r) : levelMatches(r.level, levels));

  type Row = Awaited<ReturnType<typeof getScheduleForYear>>[number];
  type Src = { r: Row; start: string; projected: boolean; refYear: number };
  const src: Src[] = [];
  const refsByYear = new Map<number, Awaited<ReturnType<typeof loadReferenceCutoffs>>>();
  for (let y = y0; y <= y1; y++) {
    refsByYear.set(y, await loadReferenceCutoffs(y));
    for (const r of await getScheduleForYear(y)) {
      const d = ymd(r.start_date);
      if (d >= a.from && d <= a.to && wanted(r)) src.push({ r, start: d, projected: false, refYear: y });
    }
  }

  // The next season's calendar is published in stages (Challengers especially), but tournaments come back in
  // the same week every year. Where 2027 isn't published yet, use last season's event 52 weeks later and say so.
  const isCh = (lvl: string) => lvl.toLowerCase().startsWith('challenger');
  const lastPublishedCh = src.filter((s) => isCh(s.r.level)).reduce((m, s) => (s.start > m ? s.start : m), '');
  const have = new Set(src.map((s) => s.r.slug));
  const prev = y1 - 1;
  refsByYear.set(prev, refsByYear.get(prev) ?? (await loadReferenceCutoffs(prev)));
  for (const r of await getScheduleForYear(prev)) {
    if (!wanted(r) || have.has(r.slug)) continue;
    const shifted = addDays(ymd(r.start_date), 364);
    if (shifted < a.from || shifted > a.to || Number(shifted.slice(0, 4)) !== y1) continue;
    if (shifted <= a.today) continue; // the past is history, never projected
    if (isCh(r.level) && shifted <= lastPublishedCh) continue; // inside the published part of the calendar: trust it as is
    src.push({ r, start: shifted, projected: true, refYear: prev });
    have.add(r.slug);
  }

  const slugs = [...new Set(src.map((s) => s.r.slug))];
  const { rows: geo } = await pool.query('select slug, latitude, longitude from tournaments where slug = any($1::text[])', [slugs]);
  const coord = new Map<string, { lat: number; lon: number }>(geo.filter((g) => g.latitude != null && g.longitude != null).map((g) => [g.slug, { lat: Number(g.latitude), lon: Number(g.longitude) }]));
  const history = await loadCutHistory(slugs, y1);

  const events: PlanEvent[] = [];
  for (const s of src) {
    const r = s.r;
    stats.considered++;
    if (s.projected) stats.projectedFromLastYear++;
    if (!knownTier(r.level) && !lookup) { stats.unknownLevel++; continue; }
    const found = coord.get(r.slug);
    if (!found && !lookup) { stats.noCoordinates++; continue; }
    const c = found ?? { lat: 0, lon: 0 };
    const start = s.start;
    const monday = mondayOf(start);
    const weekIdx = weeks.indexOf(monday);
    if (weekIdx < 0) continue;

    if (a.surfaces?.length && !a.surfaces.some((s) => r.surface.toLowerCase().includes(s.toLowerCase()))) { stats.filteredOut++; continue; }
    if (a.include_countries?.length && !a.include_countries.some((x) => (r.country ?? '').toLowerCase() === x.toLowerCase())) { stats.filteredOut++; continue; }
    if (a.exclude_countries?.some((x) => (r.country ?? '').toLowerCase() === x.toLowerCase())) { stats.filteredOut++; continue; }
    if (a.max_distance_from_home_km != null && found && haversineKm(home.lat, home.lon, c.lat, c.lon) > a.max_distance_from_home_km) { stats.filteredOut++; continue; }

    const ref = refsByYear.get(s.refYear)?.[r.slug];
    const sRef = ref?.singles;
    const dRef = ref?.doubles;
    const h = history.get(r.slug);
    // Real past cuts only (no predictions): a draw that was not full last time > the median of recent seasons > last year alone
    const inputs: EventInputs = {
      tier: r.level,
      singlesMain: (sRef?.mainOpen ? fromReference(null, sRef.fromYear, true) : fromHistory(h?.sm ?? [])) ?? (sRef ? fromReference(mainDrawCut(sRef), sRef.fromYear) : null),
      singlesQual: (sRef?.qualOpen ? fromReference(null, sRef.fromYear, true) : fromHistory(h?.sq ?? [])) ?? (sRef ? fromReference(sRef.qualCut, sRef.fromYear) : null),
      doublesMain: (dRef?.mainOpen ? fromReference(null, dRef.fromYear, true) : fromHistory(h?.dm ?? [])) ?? (dRef ? fromReference(dRef.mainCut ?? dRef.mainAlt, dRef.fromYear) : null),
    };
    if (!inputs.singlesMain && !inputs.singlesQual && !inputs.doublesMain && !lookup) { stats.noCutData++; continue; }

    const deadlines = deadlinesForEdition(s.projected ? { ...r, start_date: s.start } : r).map((d) => ({ draw: d.kindLabel, date: d.deadlineDate, time: d.timeNote, atIso: d.deadlineAtIso }));
    // an event whose first entry deadline is already behind us cannot be entered
    if (!lookup && deadlines.length && deadlines.every((d) => d.date < a.today)) { stats.deadlinePassed++; continue; }

    events.push({
      id: events.length, slug: r.slug, name: r.name, city: r.city, country: r.country, level: r.level, surface: r.surface, indoor: r.indoor,
      start, monday, weekIdx, lat: c.lat, lon: c.lon, inputs, refYear: sRef?.fromYear ?? dRef?.fromYear ?? null, deadlines,
      url: s.projected ? `${SITE}/tournaments/${r.slug}` : `${SITE}/tournaments/${r.slug}?year=${r.year}`,
      projected: s.projected,
      region: regionOf(r.country, c.lat, c.lon),
      history: h?.byYear ?? {},
      located: Boolean(found),
    });
  }
  return { events, stats };
}

// ------------------------------------------------------------------ shared setup
function setup(a: PlanArgs) {
  const today = a.today ?? new Date().toISOString().slice(0, 10);
  const from = a.from ?? getAtpSeasonStartDateUtc(CURRENT_SEASON).toISOString().slice(0, 10);
  const to = a.to ?? `${CURRENT_SEASON}-12-31`;
  const profile = loadProfile(a.player ?? 'josh');
  const weeks: string[] = [];
  for (let w = mondayOf(from); w <= to; w = addDays(w, 7)) weeks.push(w);
  return { today, from, to, profile, weeks };
}

function focusWeights(profile: Profile, focus: Focus, atDate: string) {
  const vS = valuePerPoint('singles', pointsAt(profile.singles, atDate));
  const vD = valuePerPoint('doubles', pointsAt(profile.doubles, atDate));
  let wS = vS > 0 && vD > 0 ? Math.min(4, Math.max(0.25, vS / vD)) : 1;
  let wD = 1;
  if (focus === 'singles') { wS *= 2; wD *= 0.5; }
  if (focus === 'doubles') { wS *= 0.5; wD *= 2; }
  return { wS, wD, vS, vD };
}

type Ranks = { rankS: number | null; rankD: number | null; ptsS: number; ptsD: number };
function ranksOn(profile: Profile, date: string, newS: NewResult[], newD: NewResult[]): Ranks {
  const ptsS = pointsAt(profile.singles, date, newS);
  const ptsD = pointsAt(profile.doubles, date, newD);
  return { rankS: anchoredRank('singles', profile.singles, ptsS), rankD: anchoredRank('doubles', profile.doubles, ptsD), ptsS, ptsD };
}

function evaluateAll(events: PlanEvent[], profile: Profile, newS: NewResult[], newD: NewResult[], partner: number | undefined) {
  return events.map((e) => {
    const entry = addDays(e.monday, -21); // entry ranking list: about three weeks before the event
    const rk = ranksOn(profile, entry, newS, newD);
    const partnerRank = partner ?? bestRank(rk.rankS, rk.rankD);
    return { e, rk, ev: evalEvent(e.inputs, rk.rankS, rk.rankD, partnerRank), partnerRank };
  });
}

// ------------------------------------------------------------------ entry_check
/** Home base and usual partner come from the player's profile unless the request overrides them. */
function withProfileDefaults<T extends PlanArgs>(a: T): T {
  try {
    const p = loadProfile(a.player ?? 'josh');
    return { ...a, home: a.home ?? p.home, partner_rank: a.partner_rank ?? p.partner_doubles_rank };
  } catch {
    return a;
  }
}

export type EntryArgs = PlanArgs & {
  singles_rank?: number; // typed rankings: ask about any player instead of the saved profile
  doubles_rank?: number;
  sort?: 'date' | 'value' | 'deadline';
  show?: Show;
  top?: number;
  /** One tournament by name or city (e.g. "Dallas Open"): every level is searched and only it is returned. */
  tournament?: string;
};

/** The last season with a number for this draw. */
function lastSeason(history: Record<number, SeasonCuts>, key: keyof SeasonCuts): { year: number; cut: number } | null {
  const years = Object.keys(history).map(Number).sort((x, y) => y - x);
  for (const y of years) {
    const v = history[y][key];
    if (v != null) return { year: y, cut: v };
  }
  return null;
}

/**
 * Doubles entry is the two players' best rankings added together, so against a real cut the partner has to be
 * ranked (cut - your best ranking) or better. Given for the main draw and, where the event holds one (ATP 500),
 * the doubles qualifying draw. partner_must_be_ranked is null when your own ranking is already past that cut.
 */
export function partnerNeeded(history: Record<number, SeasonCuts>, myBest: number | null) {
  if (myBest == null) return null;
  const need = (cut: number | undefined) => (cut == null ? null : { cut, partner_must_be_ranked: cut - myBest >= 1 ? cut - myBest : null });
  const by_season = Object.keys(history)
    .map(Number)
    .sort((x, y) => y - x)
    .flatMap((year) => {
      const main = need(history[year].doubles);
      const qualifying = need(history[year].doubles_qualifying);
      return main || qualifying ? [{ year, main, qualifying }] : [];
    });
  return by_season.length ? { latest: by_season[0], by_season } : null;
}

type SummaryRow = {
  name?: string;
  next_deadline?: { draw: string; date: string; days_left: number } | null;
  singles: { against_latest_cut: string } | null;
  doubles: { against_latest_cut: string; partner_needed: ReturnType<typeof partnerNeeded> } | null;
};

/** Totals across the listed events, against each one's latest real cut. Counted here so the AI never counts rows. */
export function summarize(rows: SummaryRow[]) {
  const singles = rows.flatMap((r) => (r.singles && r.singles.against_latest_cut !== 'no data' ? [r.singles.against_latest_cut] : []));
  const doubles = rows.flatMap((r) => (r.doubles && r.doubles.against_latest_cut !== 'no data' ? [r.doubles.against_latest_cut] : []));
  // the lowest-ranked partner that still got in, per event, by main draw or (ATP 500) qualifying
  const needs = rows.flatMap((r) => {
    const latest = r.doubles?.partner_needed?.latest;
    return latest ? [Math.max(latest.main?.partner_must_be_ranked ?? 0, latest.qualifying?.partner_must_be_ranked ?? 0)] : [];
  });
  // the next two closing dates, each with exactly the events it belongs to
  const closing = new Map<string, { date: string; draw: string; days_left: number; events: string[] }>();
  for (const r of rows) {
    const n = r.next_deadline;
    if (!n || !r.name) continue;
    const key = `${n.date} ${n.draw}`;
    const g = closing.get(key) ?? { date: n.date, draw: n.draw, days_left: n.days_left, events: [] };
    g.events.push(r.name);
    closing.set(key, g);
  }
  const dates = [...new Set([...closing.values()].map((g) => g.date))].sort().slice(0, 2);
  const closing_next = [...closing.values()].filter((g) => dates.includes(g.date)).sort((a, b) => a.date.localeCompare(b.date));
  return {
    ...(closing_next.length ? { closing_next } : {}),
    ...(singles.length ? { singles: { events_with_a_cut: singles.length, made_main_draw: singles.filter((t) => t.startsWith('would have made main')).length, made_at_least_qualifying: singles.filter((t) => t.startsWith('would have made')).length } } : {}),
    ...(doubles.length ? { doubles: { events_with_a_cut: doubles.length, got_in_with_the_partner_used: doubles.filter((t) => !t.startsWith('would not')).length } } : {}),
    ...(needs.length ? { by_partner_ranking: { events_with_a_doubles_cut: needs.length, gets_into: [50, 100, 150, 200, 300, 500].map((p) => ({ partner_ranked: p, events: needs.filter((n) => p <= n).length })) } } : {}),
  };
}

/**
 * THE answer to "what would I get into": calendar, deadlines, the last three seasons of real cuts and, for a
 * ranking, the chances in singles and doubles. One call covers a whole window.
 */
export async function entryCheck(args: EntryArgs) {
  const typed = args.singles_rank != null || args.doubles_rank != null;
  // typed rankings may be someone else's, so the saved player's partner does not carry over
  const a = typed ? args : withProfileDefaults(args);
  const today = a.today ?? new Date().toISOString().slice(0, 10);
  const from = a.from ?? today;
  // a named tournament may be months away: look a full year ahead for its next edition
  const to = a.to ?? addDays(from, a.tournament ? 371 : 84);
  const profile = typed ? null : loadProfile(a.player ?? 'josh');
  const weeks: string[] = [];
  for (let w = mondayOf(from); w <= to; w = addDays(w, 7)) weeks.push(w);
  const levels = a.levels?.length
    ? a.levels
    : typed
      ? (args.singles_rank ?? 9999) <= 300 || (args.doubles_rank ?? 9999) <= 120 ? TOUR_LEVELS : ['Challenger']
      : defaultLevelsFor(a);
  const { events, stats } = await loadEvents({ ...a, levels, from, to, today }, weeks, true);
  const weights = profile ? focusWeights(profile, a.focus ?? 'balanced', from > today ? from : today) : { wS: 1, wD: 1 };

  const rows = events.map((raw) => {
    // only ATP 500s hold a doubles qualifying draw; a stray number on any other level is not an entry route
    const history = raw.level === 'ATP 500' ? raw.history : Object.fromEntries(Object.entries(raw.history).map(([y, c]) => [y, { ...c, doubles_qualifying: undefined }]));
    const e = { ...raw, history };
    const rk = profile
      ? ranksOn(profile, addDays(e.monday, -21) > today ? addDays(e.monday, -21) : today, [], [])
      : { rankS: args.singles_rank ?? null, rankD: args.doubles_rank ?? null, ptsS: 0, ptsD: 0 };
    const partner = a.partner_rank ?? bestRank(rk.rankS, rk.rankD);
    const ev = evalEvent(e.inputs, rk.rankS, rk.rankD, partner);
    const team = teamRanking(rk.rankS, rk.rankD, partner);
    const lastMain = lastSeason(e.history, 'singles_main');
    const lastQual = lastSeason(e.history, 'singles_qualifying');
    const lastDbl = lastSeason(e.history, 'doubles');
    const either = ev.pMain + ev.pQual;
    // What the player is told: in how many of the last five seasons this ranking would have got in, from the real cuts.
    const year = Number(e.monday.slice(0, 4));
    const mainRecord = track(e.history, (s) => s.singles_main, rk.rankS, year);
    const eitherRecord = track(e.history, mainOrQualifying, rk.rankS, year);
    const doublesRecord = track(e.history, (s) => s.doubles, team, year);
    const hasDoublesQualifying = Object.values(e.history).some((c) => c.doubles_qualifying != null);
    const doublesEitherRecord = hasDoublesQualifying ? track(e.history, doublesMainOrQualifying, team, year) : null;
    const lastDblQual = lastSeason(e.history, 'doubles_qualifying');
    const open = Boolean(e.inputs.singlesMain?.open || e.inputs.singlesQual?.open); // draw not full: an open draw is judged by the model
    const modelVerdict = !e.inputs.singlesMain && !e.inputs.singlesQual ? 'no cut on record'
      : ev.pMain >= 0.75 ? 'likely main draw' : either >= 0.75 ? 'likely at least qualifying' : either >= 0.35 ? 'borderline' : 'unlikely';
    // whichever record is kinder: main draw alone, or main-or-qualifying over the seasons that have both
    const share = (t: typeof doublesRecord) => (t ? t.made / t.of : 0);
    const bestDoubles = share(doublesEitherRecord) > share(doublesRecord) ? doublesEitherRecord : doublesRecord;
    const doublesShare = share(bestDoubles);

    const singles = rk.rankS == null ? null : {
      your_rank: rk.rankS,
      verdict: (open ? null : verdictFromRecord(mainRecord, eitherRecord)) ?? modelVerdict,
      main_draw_record: mainRecord,
      main_or_qualifying_record: eitherRecord,
      against_latest_cut: !lastMain && !lastQual ? 'no data'
        : lastMain && rk.rankS <= lastMain.cut ? `would have made main draw (${lastMain.year})`
          : lastQual && rk.rankS <= lastQual.cut ? `would have made qualifying (${lastQual.year})` : `would not have got in (${(lastQual ?? lastMain)!.year})`,
      expected_points: round(ev.eSingles),
    };
    const doubles = team == null ? null : {
      your_best_rank: bestRank(rk.rankS, rk.rankD),
      partner_best_rank: partner,
      team_ranking: team,
      partner_needed: partnerNeeded(e.history, bestRank(rk.rankS, rk.rankD)),
      verdict: !e.inputs.doublesMain ? 'no cut on record'
        : e.inputs.doublesMain.open || !doublesRecord ? (ev.pDoubles >= 0.75 ? 'likely in' : ev.pDoubles >= 0.35 ? 'borderline' : 'unlikely')
          : (bestDoubles?.of ?? 0) >= 2 && doublesShare >= 0.75 ? 'likely in' : doublesShare >= 0.35 ? 'borderline' : 'unlikely',
      entry_record: doublesRecord,
      ...(doublesEitherRecord ? { main_or_qualifying_record: doublesEitherRecord } : {}),
      against_latest_cut: !lastDbl && !lastDblQual ? 'no data'
        : lastDbl && team <= lastDbl.cut ? `would have got in (${lastDbl.year})`
          : lastDblQual && lastDblQual.year >= (lastDbl?.year ?? 0) && team <= lastDblQual.cut ? `would have made doubles qualifying (${lastDblQual.year})`
            : `would not have got in (${(lastDbl ?? lastDblQual)!.year})`,
      expected_points: round(ev.eDoubles),
    };
    const home = a.home ?? (profile ? DEFAULT_HOME : null);
    return {
      value: weights.wS * (singles ? ev.eSingles : 0) + weights.wD * ev.eDoubles,
      row: {
        week_of: e.monday, name: e.name, city: e.city, country: e.country, level: e.level, surface: e.surface, indoor: e.indoor,
        calendar: e.projected ? 'projected from last season (dates not published yet)' : 'published',
        singles, doubles,
        cuts_by_season: e.history,
        entry_deadlines: e.deadlines.map((d) => ({ draw: d.draw, date: d.date, time: d.time, ...(d.date < today ? { passed: true } : {}) })),
        next_deadline: nextDeadline(e.deadlines, today),
        ...(home && e.located ? { distance_from_home_km: Math.round(haversineKm(home.lat, home.lon, e.lat, e.lon)) } : {}),
        page_url: e.url,
      },
    };
  });
  let shown = rows.filter((x) => matchesShow(x.row, a.show ?? 'all'));
  if (a.sort === 'deadline') {
    // soonest deadline first, and only events that can still be entered
    shown = shown.filter((x) => x.row.next_deadline).sort((x, y) => x.row.next_deadline!.date.localeCompare(y.row.next_deadline!.date) || x.row.name.localeCompare(y.row.name));
  } else if (a.sort === 'value') shown.sort((x, y) => y.value - x.value);
  else shown.sort((x, y) => x.row.week_of.localeCompare(y.row.week_of) || x.row.name.localeCompare(y.row.name));
  const top = a.top ?? 80;

  return {
    window: `${from} to ${to}`,
    ...(a.tournament ? { tournament_asked: a.tournament, ...(rows.length === 0 ? { not_found: 'No tournament by that name has an edition in this window. Try the city name, or search_tournaments.' } : {}) } : { levels }),
    rankings_used: typed
      ? { singles: args.singles_rank ?? 'not given', doubles: args.doubles_rank ?? 'not given', partner_best: args.partner_rank ?? 'same as the player' }
      : { from: `${profile!.player}'s profile (${profile!.fetched}), projected to each entry date as points expire`, partner_best: a.partner_rank ?? 'same as the player' },
    how_to_read:
      'cuts_by_season are real cuts (lower number = harder to get in): singles_main, singles_qualifying, doubles (combined team ranking, main draw), doubles_qualifying (ATP 500 only; doubles main_or_qualifying_record counts it). main_draw_record, main_or_qualifying_record (singles) and entry_record (doubles) say in how many of the last five seasons on record this ranking would have got in: made out of of, with the cut for each season listed. That is the evidence to quote ("would have made the main draw in 2 of the last 5 years"); there are no percentages. against_latest_cut is the same fact for the latest season only (for an event already played this season, that is the real cut from this season). Past seasons are not a guarantee. Doubles team ranking = each player\'s best ranking (singles or doubles) added together. No cut predictions are used. summary holds the totals across all the events looked up (latest real cut each): quote those numbers, never count events yourself.',
    sort: a.sort ?? 'date',
    events_total: shown.length,
    summary: summarize(rows.map((x) => x.row)),
    ...((a.show ?? 'all') !== 'all' ? { filter: a.show, events_before_filter: rows.length } : {}),
    ...(shown.length > top ? { truncated: `showing ${top} of ${shown.length}; narrow the dates or levels` } : {}),
    events: shown.slice(0, top).map((x) => x.row),
    projected_events: stats.projectedFromLastYear,
  };
}

const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

function describe(e: PlanEvent, rk: Ranks, ev: EventEval, partnerRank: number | null, value: number) {
  const year = Number(e.monday.slice(0, 4));
  const team = teamRanking(rk.rankS, rk.rankD, partnerRank);
  return {
    week_of: e.monday, name: e.name, city: e.city, country: e.country, level: e.level, surface: e.surface, indoor: e.indoor,
    calendar: e.projected ? 'projected from the 2026 edition (2027 dates not published yet)' : 'published',
    singles: {
      your_rank_at_entry: rk.rankS,
      main_draw_record: track(e.history, (s) => s.singles_main, rk.rankS, year),
      main_or_qualifying_record: track(e.history, mainOrQualifying, rk.rankS, year),
      expected_points: round(ev.eSingles),
      cut_basis: { main: e.inputs.singlesMain?.source ?? null, qualifying: e.inputs.singlesQual?.source ?? null },
    },
    doubles: {
      your_rank_at_entry: rk.rankD, team_ranking: team, entry_record: track(e.history, (s) => s.doubles, team, year),
      expected_points: round(ev.eDoubles), cut_basis: e.inputs.doublesMain?.source ?? null,
    },
    weighted_value: round(value),
    entry_deadlines: e.deadlines.map((d) => ({ draw: d.draw, date: d.date, time: d.time })),
    page_url: e.url,
  };
}

// ------------------------------------------------------------------ my_profile
export async function myProfile(a: { player?: string; today?: string }) {
  return profileSummary(loadProfile(a.player ?? 'josh'), a.today);
}

/** What a player is defending, from any points book (the saved profile, or one built from the stored weekly lists). */
export function profileSummary(profile: Profile, todayArg?: string) {
  const today = todayArg ?? new Date().toISOString().slice(0, 10);
  const horizonEnd = addDays(today, 371);
  const section = (tour: 'singles' | 'doubles') => {
    const tp = profile[tour];
    const bench = benchmarkFor(tour, tp.rank);
    const expiring = expiryByMonth(tp, today, horizonEnd);
    let running = tp.points;
    return {
      rank: tp.rank, points: tp.points, career_high: tp.career_high_rank ? `${tp.career_high_rank} (${tp.career_high_date ?? ''})` : null,
      counting_results: tp.countable.filter((r) => r.points > 0).length,
      points_book: [...tp.countable, ...tp.non_countable].filter((r) => r.points > 0).sort((x, y) => x.drop_date.localeCompare(y.drop_date))
        .map((r) => ({ result: `${r.event} ${r.round}`, points: r.points, drops: r.drop_date })),
      expiring_by_month: expiring.map((m) => { running -= m.expiring; return { month: m.month, points_expiring: m.expiring, points_left_if_no_new_results: running, projected_rank_if_no_new_results: anchoredRank(tour, tp, running) }; }),
      benchmark_2025: bench && {
        players_in_band: bench.players, ranking_band: bench.band, events_per_year_median: bench.events_median,
        events_per_year_middle_half: `${bench.events_p25}-${bench.events_p75}`, longest_run_of_weeks_median: bench.longest_consecutive_run_median, longest_run_p75: bench.longest_consecutive_run_p75,
      },
    };
  };
  return { player: profile.player, data_as_of: profile.fetched, singles: section('singles'), doubles: section('doubles'), note: 'Points drop 53 weeks after the tournament week (the drop dates are ATP\'s). Best 18 results count in each ranking.' };
}

// ------------------------------------------------------------------ plan_year
export async function planYear(args: PlanArgs) {
  const a = withProfileDefaults(args);
  const { today, from, to, profile, weeks } = setup(a);
  const style = PRESETS[a.style ?? 'balanced'];
  const focus = a.focus ?? 'balanced';
  const home = a.home ?? DEFAULT_HOME;
  const { events, stats } = await loadEvents({ ...a, from, to, today }, weeks);
  if (!events.length) return { error: 'No eligible events in that window with cut data.', skipped: stats };

  const w = focusWeights(profile, focus, from);
  const benchD = benchmarkFor('doubles', profile.doubles.rank);
  const benchS = benchmarkFor('singles', profile.singles.rank);
  const bench = focus === 'singles' ? benchS : benchD;
  // A typical player at this level plays the benchmark median; the 75th percentile is the ceiling, not the goal.
  const maxEvents = a.max_events ?? Math.ceil(bench?.events_median ?? 21);
  const maxRun = a.max_run_weeks ?? Math.max(2, (bench?.longest_consecutive_run_p75 ?? 6) + style.runBonus);
  const params: SolveParams = {
    weeks: weeks.length, maxRun, maxEvents, maxLegKm: a.max_leg_km ?? style.leg, maxLegAfterRestKm: style.afterRest,
    travelCostPer1000Km: a.travel_cost_per_1000km ?? style.travel, regionChangeCost: style.region, awayCostPerWeek: style.away, eventCost: a.event_cost ?? style.event,
    home, homeRegion: regionOf(null, home.lat, home.lon),
  };

  // The ranking depends on the plan and the plan depends on the ranking, so iterate.
  let newS: NewResult[] = [];
  let newD: NewResult[] = [];
  let chosen: (number | null)[] = [];
  let sig = '';
  let evals = evaluateAll(events, profile, newS, newD, a.partner_rank);
  for (let it = 0; it < 6; it++) {
    evals = evaluateAll(events, profile, newS, newD, a.partner_rank);
    const cands: Cand[][] = weeks.map(() => []);
    for (const x of evals) cands[x.e.weekIdx].push({ id: x.e.id, week: x.e.weekIdx, lat: x.e.lat, lon: x.e.lon, region: x.e.region, value: w.wS * x.ev.eSingles + w.wD * x.ev.eDoubles });
    const sol = solve(cands, params);
    chosen = sol.chosen;
    const next = chosen.filter((c) => c != null).join(',');
    newS = [];
    newD = [];
    for (const id of chosen) {
      if (id == null) continue;
      const x = evals[id];
      const eff = addDays(x.e.monday, 7);
      newS.push({ date: eff, points: x.ev.eSingles });
      newD.push({ date: eff, points: x.ev.eDoubles });
    }
    if (next === sig) break;
    sig = next;
  }
  evals = evaluateAll(events, profile, newS, newD, a.partner_rank);

  // walk the chosen weeks to get travel legs (home after two rest weeks, as in the optimizer)
  const picked = chosen.map((id, wi) => (id == null ? null : { wi, x: evals[id] }));
  let loc = home;
  let rest = 2;
  let regionChanges = 0;
  let lastRegion = params.homeRegion;
  const regionsVisited: string[] = [];
  let totalKm = 0;
  let longestRun = 0;
  let run = 0;
  const schedule = [];
  for (let wi = 0; wi < weeks.length; wi++) {
    const p = picked[wi];
    if (!p) { rest = Math.min(2, rest + 1); run = 0; if (rest >= 2) loc = home; continue; }
    const leg = haversineKm(loc.lat, loc.lon, p.x.e.lat, p.x.e.lon);
    totalKm += leg;
    if (p.x.e.region !== lastRegion) regionChanges++;
    lastRegion = p.x.e.region;
    regionsVisited.push(p.x.e.region);
    run += 1;
    longestRun = Math.max(longestRun, run);
    rest = 0;
    schedule.push({ ...describe(p.x.e, p.x.rk, p.x.ev, p.x.partnerRank, w.wS * p.x.ev.eSingles + w.wD * p.x.ev.eDoubles), leg_km_from_previous: Math.round(leg) });
    loc = { lat: p.x.e.lat, lon: p.x.e.lon };
  }
  totalKm = Math.round(totalKm);

  // reporting: expected path and Monte Carlo spread
  const endDate = weeks[weeks.length - 1];
  const sim: PlannedForSim[] = picked.filter((p): p is NonNullable<typeof p> => p != null).map((p) => ({
    date: p.x.e.monday, tier: p.x.e.level, pMain: p.x.ev.pMain, pQual: p.x.ev.pQual, pDoubles: p.x.ev.pDoubles, rankS: p.x.rk.rankS, rankD: p.x.rk.rankD,
  }));
  const mc = simulate(sim, profile.singles, profile.doubles, endDate);
  const quarterEnds = ['03-29', '06-28', '09-27', '12-27'].map((md) => `${from.slice(0, 4)}-${md}`).filter((d) => d >= from && d <= addDays(endDate, 6));
  const path = quarterEnds.map((d) => {
    const withPlan = ranksOn(profile, d, newS, newD);
    const without = ranksOn(profile, d, [], []);
    return { date: d, singles: { with_plan: withPlan.rankS, if_no_new_results: without.rankS }, doubles: { with_plan: withPlan.rankD, if_no_new_results: without.rankD } };
  });
  const now = ranksOn(profile, today, [], []);

  const cautions: string[] = [];
  const usedTiers = new Set(picked.filter(Boolean).map((p) => p!.x.e.level));
  for (const t of usedTiers) {
    if (!tierVerified(t, 'singles') || !tierVerified(t, 'doubles')) cautions.push(`Points for ${t} are approximate (not confirmed against official tables).`);
  }
  const lowSample = evals.some((x) => picked.some((p) => p?.x === x) && (x.ev.samples.doubles > 0 && x.ev.samples.doubles < 25));
  if (lowSample) cautions.push('Some expected-points estimates rest on fewer than 25 comparable 2025 results.');
  const nProjected = picked.filter((p) => p?.x.e.projected).length;
  if (nProjected) cautions.push(`${nProjected} of ${schedule.length} planned events are projected from their 2026 dates: the 2027 calendar isn't published for those weeks yet, so dates and even the event could change.`);
  // events where this ranking would not have made even qualifying in any of the seasons on record
  const noSingles = schedule.filter((s) => (s.singles.main_or_qualifying_record?.made ?? 0) === 0).length;

  return {
    player: profile.player,
    style: a.style ?? 'balanced', focus,
    summary: {
      window: `${weeks[0]} to ${endDate}`,
      events_planned: schedule.length,
      weeks_off: weeks.length - schedule.length,
      longest_run_of_weeks: longestRun,
      total_travel_km: totalKm,
      continent_changes: regionChanges,
      events_by_continent: regionsVisited.reduce<Record<string, number>>((m, r) => ((m[r] = (m[r] ?? 0) + 1), m), {}),
      expected_points_held_at_year_end: { singles: round(pointsAt(profile.singles, endDate, newS)), doubles: round(pointsAt(profile.doubles, endDate, newD)) },
      sum_of_expected_event_points: {
        singles: round(newS.reduce((s, r) => s + r.points, 0)),
        doubles: round(newD.reduce((s, r) => s + r.points, 0)),
        note: 'raw sum over every planned event; only the best 18 results count in each ranking, so use expected_points_held_at_year_end for the ranking',
      },
      events_where_singles_is_unlikely: noSingles,
      year_end_outlook: {
        singles: { now: { rank: profile.singles.rank, points: profile.singles.points }, ...mc.singles },
        doubles: { now: { rank: profile.doubles.rank, points: profile.doubles.points }, ...mc.doubles },
        simulation_runs: mc.runs,
        reading: 'points/rank at the end of the window: median plus a best-case and worst-case (10th/90th percentile) from simulating the results of the planned events.',
      },
      rank_path_by_quarter_end: path,
      projected_today_after_nothing_changes: { singles: now.rankS, doubles: now.rankD },
      benchmark_2025: {
        doubles: benchD && { band: benchD.band, events_per_year_median: benchD.events_median, middle_half: `${benchD.events_p25}-${benchD.events_p75}`, longest_run_median: benchD.longest_consecutive_run_median, longest_run_p75: benchD.longest_consecutive_run_p75 },
        singles: benchS && { band: benchS.band, events_per_year_median: benchS.events_median, middle_half: `${benchS.events_p25}-${benchS.events_p75}`, longest_run_median: benchS.longest_consecutive_run_median, longest_run_p75: benchS.longest_consecutive_run_p75 },
      },
    },
    settings_used: { max_events: maxEvents, max_consecutive_weeks: maxRun, max_leg_km: params.maxLegKm, max_leg_after_rest_km: params.maxLegAfterRestKm, travel_cost_per_1000km: params.travelCostPer1000Km, continent_change_cost: params.regionChangeCost, cost_per_week_abroad: params.awayCostPerWeek, event_cost: params.eventCost, home: home.label ?? `${home.lat},${home.lon}`, partner_best: a.partner_rank ?? "same ranking as you", singles_point_weight: round(w.wS, 2), doubles_point_weight: round(w.wD, 2) },
    schedule,
    candidates_considered: { events_in_window: stats.considered, eligible: events.length, skipped: stats },
    assumptions: [
      `Starting position is your ATP points book as of ${profile.fetched}; no new points are assumed before ${weeks[0]} (add results from earlier events if you want them counted).`,
      'Entry odds compare your projected ranking at the entry list date (about 3 weeks before) with real cuts from recent seasons and how much they varied (no cut predictions are used). Doubles uses combined team ranking.',
      'Expected points come from what players ranked near you actually scored at that level in 2025 (year-end rank is used as the player\'s level). It is an estimate, not a prediction of any match.',
      'Rank is projected from points using the 2025 year-end points-to-rank shape; early in a season the real list is thinner or thicker.',
      'Best 18 results count in each ranking; points drop after 53 weeks.',
      'Wildcards, protected rankings, special exemptions, injuries and visas are not modelled.',
      `Rest: after two consecutive weeks off the player is assumed to be home (${home.label ?? 'home base'}).`,
    ],
    cautions,
  };
}

export { toMs, daysBetween };
