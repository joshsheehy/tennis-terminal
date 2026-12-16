// Pure planning model: dates, rank<->points curves, the rolling 52-week points book, entry odds,
// expected points from real 2025 results, the year optimizer and a Monte Carlo. No database access,
// so it can be tested on its own (see plan-test.ts).

import fs from 'node:fs';
import path from 'node:path';
import { COUNTING_RESULTS, pointsFor, type Result, type Tour } from './points';

// Anonymous 2025 results data and rank curves live in data/ask (no names in them). ASK_DATA_DIR points elsewhere if needed.
export const dataDir = process.env.ASK_DATA_DIR ?? path.join(process.cwd(), 'data', 'ask');

// ------------------------------------------------------------------ dates (UTC, 'YYYY-MM-DD')
const DAY = 86_400_000;
export const toMs = (s: string) => Date.parse(`${s}T00:00:00Z`);
export const toYmd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => toYmd(toMs(s) + n * DAY);
export const mondayOf = (s: string) => {
  const dow = (new Date(toMs(s)).getUTCDay() + 6) % 7;
  return toYmd(toMs(s) - dow * DAY);
};
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY);

export function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ------------------------------------------------------------------ player profile
export type ResultRow = { date: string; event: string; round: string; points: number; drop_date: string };
export type TourProfile = {
  rank: number;
  points: number;
  career_high_rank?: number;
  career_high_date?: string;
  countable: ResultRow[];
  non_countable: ResultRow[];
};
export type Profile = {
  player: string;
  atp_id?: string;
  fetched: string;
  singles: TourProfile;
  doubles: TourProfile;
  /** Where the player is based; used for travel. */
  home?: { lat: number; lon: number; label?: string };
  /** The usual doubles partner's best ranking (singles or doubles). */
  partner_doubles_rank?: number;
};

let live: Profile | null = null;
/** The signed-up player's book read from the weekly ranking pull (see live-profile.ts). It wins over any file. */
export function setLiveProfile(profile: Profile | null): void {
  live = profile;
}

/** The live profile when there is one, otherwise the newest data/ask/<player>/*rankings_YYYY-MM-DD.json. */
export function loadProfile(player: string): Profile {
  if (live) return live;
  const dir = path.join(dataDir, player.toLowerCase().replace(/[^a-z0-9_-]/g, ''));
  if (!fs.existsSync(dir)) throw new Error(`No profile folder for "${player}" (looked in ${dir}).`);
  const files = fs.readdirSync(dir).filter((f) => /rankings_\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse();
  if (!files.length) throw new Error(`No *rankings_YYYY-MM-DD.json file in ${dir}.`);
  return JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8')) as Profile;
}

// ------------------------------------------------------------------ rank <-> points curves
type Curve = { pts: number[]; rank: number[] };
let curves: { singles: Curve; doubles: Curve } | null = null;

function buildCurve(pairs: number[][]): Curve {
  // A better rank can never hold fewer points than a worse rank. Walk up from the bottom and drop any row that
  // breaks that (the source list has one duplicated player: #884 with 2 points, who is really #1633).
  const sorted = [...pairs].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  let floor = 0;
  const clean: number[][] = [];
  for (const [rank, pts] of sorted) {
    if (pts < floor) continue;
    floor = pts;
    clean.push([rank, pts]);
  }
  // one entry per points value (ties share the better rank), points descending
  const best = new Map<number, number>();
  for (const [rank, pts] of clean) if (pts > 0 && (!best.has(pts) || rank < best.get(pts)!)) best.set(pts, rank);
  const pts = [...best.keys()].sort((a, b) => b - a);
  return { pts, rank: pts.map((p) => best.get(p)!) };
}

function getCurves() {
  if (!curves) {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'rank_curves.json'), 'utf8')) as { singles: number[][]; doubles: number[][] };
    curves = { singles: buildCurve(raw.singles), doubles: buildCurve(raw.doubles) };
  }
  return curves;
}

/** Ranking a points total would hold (2025 year-end shape). null = no points = unranked. */
export function rankForPoints(tour: Tour, points: number): number | null {
  if (points <= 0) return null;
  const c = getCurves()[tour];
  const n = c.pts.length;
  if (points >= c.pts[0]) return c.rank[0];
  if (points <= c.pts[n - 1]) {
    // below the bottom of the list: extend the curve as a power law fitted on its last stretch
    const m = Math.min(30, n - 1);
    const k = Math.max(0.5, (Math.log(c.rank[n - 1]) - Math.log(c.rank[n - 1 - m])) / (Math.log(c.pts[n - 1 - m]) - Math.log(c.pts[n - 1])));
    return Math.round(c.rank[n - 1] * (c.pts[n - 1] / points) ** k);
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (c.pts[mid] >= points) lo = mid;
    else hi = mid;
  }
  const t = (c.pts[lo] - points) / (c.pts[lo] - c.pts[hi]);
  return Math.round(Math.exp(Math.log(c.rank[lo]) + t * (Math.log(c.rank[hi]) - Math.log(c.rank[lo]))));
}

/**
 * Like rankForPoints, but anchored to the player's real ranking: the curve is a 2025 shape, so on its own it
 * can put today's points at a different rank than the one on the official list (and show a better rank after
 * points drop). The curve is scaled so the current points give exactly the current ranking, and a rank that
 * moves later moves along the same curve.
 */
export function anchoredRank(tour: Tour, tp: { rank: number; points: number }, points: number): number | null {
  const r = rankForPoints(tour, points);
  if (r == null) return null;
  const base = rankForPoints(tour, tp.points);
  if (!base || !tp.rank) return r;
  return Math.max(1, Math.round(r * (tp.rank / base)));
}

/** How much one extra ranking point improves the (log) ranking right now. Used to weigh singles vs doubles. */
export function valuePerPoint(tour: Tour, points: number): number {
  const d = Math.max(5, points * 0.1);
  const a = rankForPoints(tour, Math.max(1, points));
  const b = rankForPoints(tour, Math.max(1, points) + d);
  if (!a || !b) return 0;
  return Math.max(0, Math.log(a) - Math.log(b)) / d;
}

// ------------------------------------------------------------------ the rolling points book
export type NewResult = { date: string; points: number }; // date = first Monday the points count

/** Points held on `date`: old results until their drop date, new results for 52 weeks, best 18 only. */
export function pointsAt(tp: TourProfile, date: string, news: NewResult[] = []): number {
  const held: number[] = [];
  for (const r of tp.countable) if (r.points > 0 && date < r.drop_date) held.push(r.points);
  for (const r of tp.non_countable) if (r.points > 0 && date < r.drop_date) held.push(r.points);
  for (const n of news) if (n.points > 0 && n.date <= date && date < addDays(n.date, 364)) held.push(n.points);
  held.sort((a, b) => b - a);
  return held.slice(0, COUNTING_RESULTS).reduce((s, x) => s + x, 0);
}

/** Points expiring by calendar month (for the defending view). */
export function expiryByMonth(tp: TourProfile, fromYmd: string, toYmdIncl: string) {
  const out = new Map<string, { month: string; expiring: number; events: string[] }>();
  for (const r of [...tp.countable, ...tp.non_countable]) {
    if (r.points <= 0 || r.drop_date < fromYmd || r.drop_date > toYmdIncl) continue;
    const m = r.drop_date.slice(0, 7);
    const e = out.get(m) ?? { month: m, expiring: 0, events: [] };
    e.expiring += r.points;
    e.events.push(`${r.event} ${r.round} ${r.points} (drops ${r.drop_date})`);
    out.set(m, e);
  }
  return [...out.values()].sort((a, b) => a.month.localeCompare(b.month));
}

// ------------------------------------------------------------------ expected points from real results
type SRow = [number, string, string, string]; // rank, tier, route, result
type DRow = [number, string, string]; // rank, tier, result
let sIdx: Map<string, [number, string][]> | null = null;
let dIdx: Map<string, [number, string][]> | null = null;

function loadResults() {
  if (sIdx && dIdx) return;
  sIdx = new Map();
  dIdx = new Map();
  for (const [rank, tier, route, result] of JSON.parse(fs.readFileSync(path.join(dataDir, 'results_singles.json'), 'utf8')) as SRow[]) {
    const k = `${tier}|${route}`;
    if (!sIdx.has(k)) sIdx.set(k, []);
    sIdx.get(k)!.push([rank, result]);
  }
  for (const [rank, tier, result] of JSON.parse(fs.readFileSync(path.join(dataDir, 'results_doubles.json'), 'utf8')) as DRow[]) {
    if (!dIdx.has(tier)) dIdx.set(tier, []);
    dIdx.get(tier)!.push([rank, result]);
  }
}

export type Outcomes = {
  ev: number; // expected points for one event, given entry
  n: number; // real 2025 results behind it
  window: number; // rank window used, as ln-rank half-width (0.2 = about +-22%)
  dist: { pts: number; p: number }[];
};
const outcomeCache = new Map<string, Outcomes>();

/**
 * What players ranked near `rank` actually scored at this tier in 2025, as a points distribution.
 * route 'M' = direct main draw, 'Q' = through qualifying (singles).
 */
export function outcomes(tour: Tour, tier: string, route: 'M' | 'Q', rank: number): Outcomes {
  loadResults();
  const key = `${tour}|${tier}|${route}|${Math.round(Math.log(Math.max(1, rank)) / 0.05)}`;
  const hit = outcomeCache.get(key);
  if (hit) return hit;
  const rows = (tour === 'singles' ? sIdx!.get(`${tier}|${route}`) : dIdx!.get(tier)) ?? [];
  const lr = Math.log(Math.max(1, rank));
  let w = 0.2;
  let sel = rows.filter((r) => Math.abs(Math.log(r[0]) - lr) <= w);
  while (sel.length < 40 && w < 1.2) {
    w *= 1.4;
    sel = rows.filter((r) => Math.abs(Math.log(r[0]) - lr) <= w);
  }
  let res: Outcomes;
  if (sel.length < 10) {
    res = { ev: 0, n: sel.length, window: w, dist: [{ pts: 0, p: 1 }] };
  } else {
    const agg = new Map<number, number>();
    for (const [, r] of sel) {
      const pts = pointsFor(tour, tier, r as Result, route);
      agg.set(pts, (agg.get(pts) ?? 0) + 1);
    }
    const dist = [...agg.entries()].map(([pts, c]) => ({ pts, p: c / sel.length })).sort((a, b) => a.pts - b.pts);
    res = { ev: dist.reduce((s, d) => s + d.pts * d.p, 0), n: sel.length, window: w, dist };
  }
  outcomeCache.set(key, res);
  return res;
}

// ------------------------------------------------------------------ entry odds
export type CutBelief = { mean: number; sd: number; open?: boolean; source: string };

function phi(x: number): number {
  // standard normal CDF (Abramowitz-Stegun 7.1.26)
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

/** Chance a ranking (or combined team ranking) gets in when the cut is uncertain. Lower number = better. */
export function pEntry(rank: number, cut: CutBelief | null): number {
  if (!cut) return 0;
  if (cut.open) return 1;
  return phi((cut.mean - rank) / cut.sd);
}

export type EventInputs = {
  tier: string;
  singlesMain: CutBelief | null;
  singlesQual: CutBelief | null;
  doublesMain: CutBelief | null;
};
export type EventEval = {
  pMain: number;
  pQual: number;
  pDoubles: number;
  eSingles: number;
  eDoubles: number;
  samples: { singlesMain: number; singlesQual: number; doubles: number };
};

export const UNRANKED_SINGLES = 2500;

/** A player's doubles entry ranking is his BEST ranking, singles or doubles (2026 ATP Rulebook, ch. 7). */
export function bestRank(rankS: number | null, rankD: number | null): number | null {
  if (rankS == null) return rankD;
  if (rankD == null) return rankS;
  return Math.min(rankS, rankD);
}

/** Combined team ranking: each player's best ranking added together. No partner given = one like the player. */
export function teamRanking(rankS: number | null, rankD: number | null, partnerBest: number | null): number | null {
  const own = bestRank(rankS, rankD);
  return own == null ? null : own + (partnerBest ?? own);
}

export function evalEvent(ev: EventInputs, rankS: number | null, rankD: number | null, partnerRank: number | null): EventEval {
  const rs = rankS ?? UNRANKED_SINGLES;
  const pMain = pEntry(rs, ev.singlesMain);
  const pQual = Math.max(0, pEntry(rs, ev.singlesQual) - pMain);
  const rd = rankD ?? bestRank(rankS, rankD) ?? UNRANKED_SINGLES; // his level in doubles, for expected points
  const team = teamRanking(rankS, rankD, partnerRank) ?? UNRANKED_SINGLES + (partnerRank ?? UNRANKED_SINGLES);
  const pDoubles = pEntry(team, ev.doublesMain);
  const oM = pMain > 0.005 ? outcomes('singles', ev.tier, 'M', rs) : null;
  const oQ = pQual > 0.005 ? outcomes('singles', ev.tier, 'Q', rs) : null;
  const oD = pDoubles > 0.005 ? outcomes('doubles', ev.tier, 'M', rd) : null;
  return {
    pMain,
    pQual,
    pDoubles,
    eSingles: pMain * (oM?.ev ?? 0) + pQual * (oQ?.ev ?? 0),
    eDoubles: pDoubles * (oD?.ev ?? 0),
    samples: { singlesMain: oM?.n ?? 0, singlesQual: oQ?.n ?? 0, doubles: oD?.n ?? 0 },
  };
}

// ------------------------------------------------------------------ the optimizer
export type Cand = { id: number; week: number; lat: number; lon: number; value: number; region: string };
export type SolveParams = {
  weeks: number;
  maxRun: number; // most consecutive weeks of events
  maxEvents: number;
  maxLegKm: number; // longest hop allowed between consecutive weeks
  maxLegAfterRestKm: number; // longest hop allowed when the week before was a rest week
  travelCostPer1000Km: number; // in weighted points
  regionChangeCost: number; // extra cost of changing continent (jet lag, a whole new trip)
  awayCostPerWeek: number; // every week spent on another continent than home (lodging, food, time away)
  eventCost: number; // in weighted points (fees, time, wear)
  home: { lat: number; lon: number };
  homeRegion: string;
};

const AMERICAS = ['argentina', 'bolivia', 'brazil', 'canada', 'chile', 'colombia', 'dominican republic', 'ecuador', 'el salvador', 'jamaica', 'mexico', 'paraguay', 'peru', 'united states', 'usa', 'uruguay'];
const AFRICA = ["côte d'ivoire", "cote d'ivoire", 'egypt', 'morocco', 'republic of the congo', 'rwanda', 'south africa', 'tunisia'];
const ASIA = ['bahrain', 'china', 'chinese taipei', 'hong kong', 'india', 'japan', 'kazakhstan', 'qatar', 'south korea', 'thailand', 'united arab emirates', 'vietnam'];
const OCEANIA = ['australia', 'new caledonia', 'new zealand'];

/** Continent-level region, from the country when known, otherwise from coordinates. */
export function regionOf(country: string | null, lat: number, lon: number): string {
  const c = (country ?? '').toLowerCase();
  if (AMERICAS.includes(c)) return 'americas';
  if (AFRICA.includes(c)) return 'africa';
  if (ASIA.includes(c)) return 'asia';
  if (OCEANIA.includes(c)) return 'oceania';
  if (c) return 'europe';
  if (lon < -30) return 'americas';
  if (lon > 110 && lat < -10) return 'oceania';
  if (lon > 60) return 'asia';
  if (lat < 33 && lon > -20 && lon < 55) return 'africa';
  return 'europe';
}

/**
 * One event (or rest) per week. Dynamic program over (where you are, run length, rest weeks, events so far).
 * After two rest weeks in a row the player is back home; after one he is still where he last played.
 */
export function solve(cands: Cand[][], p: SolveParams): { chosen: (number | null)[]; value: number } {
  const coords = new Map<number, { lat: number; lon: number }>();
  const regions = new Map<number, string>();
  for (const w of cands) for (const c of w) { coords.set(c.id, { lat: c.lat, lon: c.lon }); regions.set(c.id, c.region); }
  const where = (loc: number) => (loc === 0 ? p.home : coords.get(loc - 1)!);
  const regionAt = (loc: number) => (loc === 0 ? p.homeRegion : regions.get(loc - 1)!);
  /** Flying home from where the player is: distance cost, plus a continent change if he is abroad. */
  const returnCost = (at: { lat: number; lon: number }, abroad: boolean) =>
    (p.travelCostPer1000Km * haversineKm(at.lat, at.lon, p.home.lat, p.home.lon)) / 1000 + (abroad ? p.regionChangeCost : 0);
  const enc = (loc: number, r: number, rest: number, n: number) => ((loc * 16 + r) * 3 + rest) * 64 + n;

  type Node = { v: number; prev: number; choice: number | null };
  let cur = new Map<number, Node>([[enc(0, 0, 2, 0), { v: 0, prev: -1, choice: null }]]);
  const hist: Map<number, Node>[] = [];

  for (let w = 0; w < p.weeks; w++) {
    const next = new Map<number, Node>();
    const put = (key: number, node: Node) => {
      const old = next.get(key);
      if (!old || node.v > old.v) next.set(key, node);
    };
    for (const [key, node] of cur) {
      const n = key % 64;
      const rest = Math.floor(key / 64) % 3;
      const r = Math.floor(key / 192) % 16;
      const loc = Math.floor(key / 3072);
      // rest week. After two in a row the player flies home (and pays for it); a single rest week abroad still costs a week away.
      const nrest = Math.min(2, rest + 1);
      let restCost = 0;
      if (loc !== 0) {
        const at = where(loc);
        const abroad = regionAt(loc) !== p.homeRegion;
        if (nrest >= 2) restCost = returnCost(at, abroad);
        else if (abroad) restCost = p.awayCostPerWeek;
      }
      put(enc(nrest >= 2 ? 0 : loc, 0, nrest, n), { v: node.v - restCost, prev: key, choice: null });
      // play
      if (n + 1 > p.maxEvents || r + 1 > p.maxRun) continue;
      const from = where(loc);
      for (const c of cands[w]) {
        const d = haversineKm(from.lat, from.lon, c.lat, c.lon);
        if (d > (r > 0 ? p.maxLegKm : p.maxLegAfterRestKm)) continue;
        const regionCost = regionAt(loc) !== c.region ? p.regionChangeCost : 0;
        const away = c.region !== p.homeRegion ? p.awayCostPerWeek : 0;
        const v = node.v + c.value - (p.travelCostPer1000Km * d) / 1000 - regionCost - away - p.eventCost;
        put(enc(c.id + 1, r + 1, 0, n + 1), { v, prev: key, choice: c.id });
      }
    }
    hist.push(next);
    cur = next;
  }
  let bestKey = -1;
  let best = -Infinity;
  for (const [k, nd] of cur) {
    // the trip home at the end of the season is part of the cost too
    const loc = Math.floor(k / 3072);
    const v = loc === 0 ? nd.v : nd.v - returnCost(where(loc), regionAt(loc) !== p.homeRegion);
    if (v > best) { best = v; bestKey = k; }
  }
  const chosen: (number | null)[] = new Array(p.weeks).fill(null);
  let key = bestKey;
  for (let w = p.weeks - 1; w >= 0; w--) {
    const nd = hist[w].get(key)!;
    chosen[w] = nd.choice;
    key = nd.prev;
  }
  return { chosen, value: best };
}

// ------------------------------------------------------------------ Monte Carlo
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type PlannedForSim = {
  date: string; // Monday of the event week
  tier: string;
  pMain: number;
  pQual: number;
  pDoubles: number;
  rankS: number | null;
  rankD: number | null;
};

function draw(dist: { pts: number; p: number }[], u: number): number {
  let acc = 0;
  for (const d of dist) {
    acc += d.p;
    if (u <= acc) return d.pts;
  }
  return dist[dist.length - 1].pts;
}

/** Simulate the planned events many times; returns points and rank spread on `onDate`. */
export function simulate(plan: PlannedForSim[], s: TourProfile, d: TourProfile, onDate: string, runs = 600, seed = 7) {
  const rand = rng(seed);
  const finalS: number[] = [];
  const finalD: number[] = [];
  for (let i = 0; i < runs; i++) {
    const newS: NewResult[] = [];
    const newD: NewResult[] = [];
    for (const e of plan) {
      const eff = addDays(e.date, 7);
      const rs = e.rankS ?? UNRANKED_SINGLES;
      const u = rand();
      if (u < e.pMain) newS.push({ date: eff, points: draw(outcomes('singles', e.tier, 'M', rs).dist, rand()) });
      else if (u < e.pMain + e.pQual) newS.push({ date: eff, points: draw(outcomes('singles', e.tier, 'Q', rs).dist, rand()) });
      if (rand() < e.pDoubles) newD.push({ date: eff, points: draw(outcomes('doubles', e.tier, 'M', e.rankD ?? UNRANKED_SINGLES).dist, rand()) });
    }
    finalS.push(pointsAt(s, onDate, newS));
    finalD.push(pointsAt(d, onDate, newD));
  }
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
  const spread = (tour: Tour, xs: number[]) => {
    const tp = tour === 'singles' ? s : d;
    return {
      points: { p10: q(xs, 0.1), p50: q(xs, 0.5), p90: q(xs, 0.9) },
      // better ranking = fewer points' worth of ranks: p10 points -> worst rank
      rank: { best_case: anchoredRank(tour, tp, q(xs, 0.9)), median: anchoredRank(tour, tp, q(xs, 0.5)), worst_case: anchoredRank(tour, tp, q(xs, 0.1)) },
    };
  };
  return { runs, singles: spread('singles', finalS), doubles: spread('doubles', finalD) };
}
