/**
 * Player lookup: search a name, get the ranking (and points) from the weekly ATP list, and the breakdown of
 * what makes up those points. Pure functions only; the database side is in player-store.ts.
 */
import type { RankedPlayer } from './after-alts';

export type Kind = 'singles' | 'doubles';

/** One tournament result inside a player's ranking, as stored. */
export type BreakdownEvent = {
  id: string; // ATP event id (the same event can recur across weeks only as different editions)
  name: string;
  date: string; // YYYY-MM-DD, the Monday of the event week
  round: string; // W, F, SF, QF, R16 …
  points: number;
  dropDate: string; // YYYY-MM-DD, the Monday the result leaves the ranking
  counts: boolean; // false = "non-countable": played, but not among the results currently adding to the total
  type: string; // GS, 1000, 500, 250, CH, WC, UC, LVR, Q …
};

/** [id, name, date, round, points, dropDate, counts(1|0), type] — what is kept in the database. */
export type CompactEvent = [string, string, string, string, number, string, 0 | 1, string];

export const compactEvent = (e: BreakdownEvent): CompactEvent => [e.id, e.name, e.date, e.round, e.points, e.dropDate, e.counts ? 1 : 0, e.type];
export const expandEvent = (c: CompactEvent): BreakdownEvent => ({
  id: c[0], name: c[1], date: c[2], round: c[3], points: c[4], dropDate: c[5], counts: c[6] === 1, type: c[7],
});

const day = (iso: unknown): string => (typeof iso === 'string' ? iso.slice(0, 10) : '');

/** Turns ATP's /-/www/rank/breakdown/<id>/<sgl|dbl>/roll JSON into compact events. Returns null if it is not that JSON. */
export function parseBreakdownJson(json: unknown): { rank: number | null; points: number | null; events: CompactEvent[] } | null {
  if (!json || typeof json !== 'object') return null;
  const j = json as { Rank?: unknown; Points?: unknown; Breakdown?: unknown };
  if (!Array.isArray(j.Breakdown)) return null;
  const events: CompactEvent[] = [];
  for (const section of j.Breakdown as Array<{ EventClass?: string; EventType?: string; Events?: unknown }>) {
    const counts = !/^non-countable/i.test(section.EventClass ?? '');
    for (const raw of Array.isArray(section.Events) ? (section.Events as Array<Record<string, unknown>>) : []) {
      const round = (raw.HiRound as { ShortName?: string } | null)?.ShortName ?? '';
      events.push([
        String(raw.EventId ?? ''),
        String(raw.EventName ?? ''),
        day(raw.EventDate),
        round,
        typeof raw.Points === 'number' ? raw.Points : 0,
        day(raw.PointsDropDate),
        counts ? 1 : 0,
        String(section.EventType ?? ''),
      ]);
    }
  }
  return {
    rank: typeof j.Rank === 'number' ? j.Rank : null,
    points: typeof j.Points === 'number' ? j.Points : null,
    events,
  };
}

// ---------- names ----------

/** "José Luis Dávila-Pérez" -> "avila davila jose luis perez" style: accents off, letters only, sorted. Order-free. */
export function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .sort()
    .join(' ');
}

// ---------- the directory (ATP ids) joined to the PDF rows ----------

export type DirectoryEntry = { id: string; slug: string; rank: number };

/** Identifies a person across weekly lists (ranks move, the name and country do not). */
export const personKey = (surname: string, first: string, country: string): string => `${nameKey(`${first} ${surname}`)}|${country}`;

/**
 * ATP's own rankings pages carry the id; the PDFs do not. Join on rank first, then on the name.
 * `exactOnly` skips the looser second pass, for a directory that only holds part of that week's list.
 */
export function matchIds(players: RankedPlayer[], directory: DirectoryEntry[], exactOnly = false): Array<string | null> {
  const byRank = new Map<number, DirectoryEntry[]>();
  for (const d of directory) byRank.set(d.rank, [...(byRank.get(d.rank) ?? []), d]);
  const taken = new Set<string>();
  const out: Array<string | null> = players.map(() => null);
  // Exact name first so a tie group is never paired by position.
  players.forEach(([rank, surname, first], i) => {
    const want = nameKey(`${first} ${surname}`);
    const hit = (byRank.get(rank) ?? []).find((d) => !taken.has(d.id) && nameKey(d.slug.replace(/-/g, ' ')) === want);
    if (hit) {
      out[i] = hit.id;
      taken.add(hit.id);
    }
  });
  // Then a looser pass: same rank, and every token of the slug appears in the PDF name (or the reverse).
  players.forEach(([rank, surname, first], i) => {
    if (exactOnly || out[i]) return;
    const want = new Set(nameKey(`${first} ${surname}`).split(' '));
    const hit = (byRank.get(rank) ?? []).find((d) => {
      if (taken.has(d.id)) return false;
      const have = nameKey(d.slug.replace(/-/g, ' ')).split(' ');
      const shared = have.filter((t) => want.has(t)).length;
      return shared >= 2 || (shared >= 1 && (byRank.get(rank) ?? []).filter((x) => !taken.has(x.id)).length === 1);
    });
    if (hit) {
      out[i] = hit.id;
      taken.add(hit.id);
    }
  });
  return out;
}

/**
 * Fills ids that this week's directory does not cover (a new list is out, its directory is not) from people
 * matched in earlier weeks. Ambiguous names (two people, one name and country) are left alone.
 */
export function fillKnownIds(players: RankedPlayer[], ids: Array<string | null>, known: Map<string, string>): Array<string | null> {
  const count = new Map<string, number>();
  for (const [, surname, first, country] of players) {
    const k = personKey(surname, first, country);
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const taken = new Set(ids.filter(Boolean));
  return players.map(([, surname, first, country], i) => {
    if (ids[i]) return ids[i];
    const k = personKey(surname, first, country);
    const id = count.get(k) === 1 ? known.get(k) : undefined;
    if (!id || taken.has(id)) return null;
    taken.add(id);
    return id;
  });
}

/**
 * Who has the same numbers as in last week's list, so their breakdown cannot have changed and need not be
 * fetched again. `previous` must be the list exactly one week before. Anyone who had points dropping is always
 * fetched: an old result can leave the week an equal one arrives, which leaves every other number the same.
 */
export function unchangedIds(
  kind: Kind,
  previous: { players: RankedPlayer[]; stats: number[][] | null },
  current: { players: RankedPlayer[]; stats: number[][] | null; ids: Array<string | null> }
): string[] {
  if (!previous.stats || !current.stats) return [];
  const cols = kind === 'singles' ? [0, 1, 2, 3, 4, 6] : [0, 1, 3];
  const dropping = kind === 'singles' ? 5 : 2;
  const sig = (stats: number[]) => cols.map((c) => stats[c]).join(',');
  const before = new Map<string, string | null>();
  previous.players.forEach(([, surname, first, country], i) => {
    const k = personKey(surname, first, country);
    const stats = previous.stats![i];
    before.set(k, before.has(k) || stats[dropping] !== 0 ? null : sig(stats));
  });
  return current.players.flatMap(([, surname, first, country], i) => {
    const id = current.ids[i];
    return id && before.get(personKey(surname, first, country)) === sig(current.stats![i]) ? [id] : [];
  });
}

// ---------- the search index ----------

export type RankLine = { rank: number; points: number; dropping: number | null; nextBest: number | null; played: number | null };

export type PlayerEntry = {
  key: string; // ATP id when known, otherwise "n:<nameKey>|<country>"
  atpId: string | null;
  name: string; // "Joshua Sheehy"
  country: string;
  singles: RankLine | null;
  doubles: RankLine | null;
};

type SnapshotRows = { players: RankedPlayer[]; stats: number[][] | null; ids: Array<string | null> };

function lineOf(kind: Kind, rank: number, stats: number[] | undefined): RankLine {
  if (!stats) return { rank, points: 0, dropping: null, nextBest: null, played: null };
  return kind === 'singles'
    ? { rank, points: stats[0] ?? 0, played: stats[4] ?? null, dropping: stats[5] ?? null, nextBest: stats[6] ?? null }
    : { rank, points: stats[0] ?? 0, played: stats[1] ?? null, dropping: stats[2] ?? null, nextBest: stats[3] ?? null };
}

/** Merges the singles and doubles lists into one row per person. */
export function buildPlayerIndex(singles: SnapshotRows | null, doubles: SnapshotRows | null): PlayerEntry[] {
  const byKey = new Map<string, PlayerEntry>();
  const add = (kind: Kind, rows: SnapshotRows | null) => {
    if (!rows) return;
    rows.players.forEach(([rank, surname, first, country], i) => {
      const atpId = rows.ids[i];
      const name = `${first} ${surname}`.trim();
      const key = atpId ?? `n:${nameKey(name)}|${country}`;
      const entry = byKey.get(key) ?? { key, atpId, name, country, singles: null, doubles: null };
      entry[kind] = lineOf(kind, rank, rows.stats?.[i]);
      if (!entry.country && country) entry.country = country;
      byKey.set(key, entry);
    });
  };
  add('singles', singles);
  add('doubles', doubles);
  return [...byKey.values()];
}

const best = (p: PlayerEntry) => Math.min(p.singles?.rank ?? Infinity, p.doubles?.rank ?? Infinity);

/** A stored pick matches by ATP id, or by name and country if it was made before ids were known. */
export function matchesKey(p: Pick<PlayerEntry, 'key' | 'name' | 'country'>, key: string): boolean {
  return p.key === key || `n:${nameKey(p.name)}|${p.country}` === key;
}

/** Every word typed must start a word of the name, in any order ("fok dav", "sheehy jo"). */
export function searchPlayers(index: PlayerEntry[], query: string, limit = 12): PlayerEntry[] {
  const words = nameKey(query).split(' ').filter(Boolean);
  if (words.length === 0 || words.join('').length < 2) return [];
  const hits = index.filter((p) => {
    const tokens = nameKey(p.name).split(' ');
    return words.every((w) => tokens.some((t) => t.startsWith(w)));
  });
  // Exact surname/first-name hits before partial ones, then best ranked.
  const exact = (p: PlayerEntry) => {
    const tokens = nameKey(p.name).split(' ');
    return words.every((w) => tokens.includes(w)) ? 0 : 1;
  };
  return hits.sort((a, b) => exact(a) - exact(b) || best(a) - best(b) || a.name.localeCompare(b.name)).slice(0, limit);
}

// ---------- doubles pair ----------

/**
 * ATP rulebook ch. 7: a team's direct-acceptance number is the sum of each player's best ranking, singles
 * or doubles. Protected rankings are not modelled.
 */
export function bestRank(p: Pick<PlayerEntry, 'singles' | 'doubles'>): { rank: number; from: Kind } | null {
  const s = p.singles?.rank ?? null;
  const d = p.doubles?.rank ?? null;
  if (s == null && d == null) return null;
  if (d == null || (s != null && s <= d)) return { rank: s as number, from: 'singles' };
  return { rank: d, from: 'doubles' };
}

export function combinedRank(a: PlayerEntry, b: PlayerEntry): { total: number; a: ReturnType<typeof bestRank>; b: ReturnType<typeof bestRank> } | null {
  const ra = bestRank(a);
  const rb = bestRank(b);
  if (!ra || !rb) return null;
  return { total: ra.rank + rb.rank, a: ra, b: rb };
}

// ---------- what's coming off ----------

export type DropWeek = {
  dropDate: string;
  leaving: BreakdownEvent[]; // counting results that leave on this Monday
  leavingPoints: number;
  replacedBy: number; // estimate: the best non-counting results that step in for dropped "best of" slots
  net: number; // replacedBy - leavingPoints
};

/**
 * Week by week, which counting results leave and roughly what steps in. Only "best of other" results are
 * refilled from the non-counting pile; mandatory results (Slams, Masters, 500s) are not, so those weeks show
 * the full loss. The PDF's own "Points Dropping" / "Next Best" columns are authoritative for the coming Monday.
 */
export function projectDrops(events: BreakdownEvent[], today: string, weeks = 12): DropWeek[] {
  const horizon = new Date(`${today}T00:00:00Z`);
  horizon.setUTCDate(horizon.getUTCDate() + weeks * 7);
  const horizonIso = horizon.toISOString().slice(0, 10);
  const dates = [...new Set(events.filter((e) => e.counts && e.dropDate > today && e.dropDate <= horizonIso).map((e) => e.dropDate))].sort();
  const pool = events.filter((e) => !e.counts && e.points > 0).sort((a, b) => b.points - a.points);
  const used = new Set<string>();
  return dates.map((dropDate) => {
    const leaving = events.filter((e) => e.counts && e.dropDate === dropDate);
    let replacedBy = 0;
    let slots = leaving.filter((e) => !['GS', '1000', 'WC'].includes(e.type)).length;
    for (const e of pool) {
      if (slots <= 0) break;
      if (used.has(`${e.id}|${e.date}`) || e.dropDate <= dropDate) continue;
      used.add(`${e.id}|${e.date}`);
      replacedBy += e.points;
      slots -= 1;
    }
    const leavingPoints = leaving.reduce((n, e) => n + e.points, 0);
    return { dropDate, leaving, leavingPoints, replacedBy, net: replacedBy - leavingPoints };
  });
}
