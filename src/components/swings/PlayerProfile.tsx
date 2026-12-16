'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  bestRank,
  combinedRank,
  projectDrops,
  type BreakdownEvent,
  type Kind,
  type PlayerEntry,
} from '@/lib/players';

// "Find yourself" instead of typing a ranking: pick a player once and the singles rank follows the weekly ATP
// list. Pick a doubles partner and the combined number (each player's best ranking, added) follows too.

const ME_KEY = 'swings.player';
const PARTNER_KEY = 'swings.partner';

function readStored(key: string): PlayerEntry | null {
  try {
    const raw = localStorage.getItem(key);
    const p = raw ? (JSON.parse(raw) as PlayerEntry) : null;
    return p && typeof p.key === 'string' && typeof p.name === 'string' ? p : null;
  } catch {
    return null;
  }
}
function writeStored(key: string, p: PlayerEntry | null) {
  try {
    if (p) localStorage.setItem(key, JSON.stringify(p));
    else localStorage.removeItem(key);
  } catch {
    // storage blocked: the pick just lasts for this visit
  }
}

export type PlayerProfile = {
  me: PlayerEntry | null;
  partner: PlayerEntry | null;
  /** The pair's combined number (each player's best ranking added), when both are picked. */
  pair: ReturnType<typeof combinedRank>;
  chooseMe: (p: PlayerEntry | null) => void;
  choosePartner: (p: PlayerEntry | null) => void;
  /** Forget both picks. */
  clear: () => void;
};

/**
 * Keeps the picked player and partner, refreshes both from the server on every visit (ranks move each Monday),
 * and reports the numbers the entry check uses: the player's singles rank, and the pair's combined rank.
 */
export function usePlayerProfile(setSingles: (rank: number | null) => void, setDoubles: (rank: number | null) => void): PlayerProfile {
  const [me, setMe] = useState<PlayerEntry | null>(null);
  const [partner, setPartner] = useState<PlayerEntry | null>(null);
  const sync = useRef({ setSingles, setDoubles });
  sync.current = { setSingles, setDoubles };

  const apply = useCallback((nextMe: PlayerEntry | null, nextPartner: PlayerEntry | null) => {
    setMe(nextMe);
    setPartner(nextPartner);
    writeStored(ME_KEY, nextMe);
    writeStored(PARTNER_KEY, nextPartner);
  }, []);

  useEffect(() => {
    const storedMe = readStored(ME_KEY);
    const storedPartner = readStored(PARTNER_KEY);
    setMe(storedMe);
    setPartner(storedPartner);
    const keys = [storedMe?.key, storedPartner?.key].filter((k): k is string => !!k);
    if (!keys.length) return;
    const controller = new AbortController();
    fetch(`/api/player-search?keys=${encodeURIComponent(keys.join(','))}`, { signal: controller.signal })
      .then((r) => r.json() as Promise<{ ok: boolean; results?: PlayerEntry[] }>)
      .then((data) => {
        if (!data.ok || !data.results) return;
        const fresh = (k?: string) => data.results?.find((p) => p.key === k) ?? null;
        // A player who dropped off the list keeps their last stored numbers rather than vanishing.
        const nextMe = fresh(storedMe?.key) ?? storedMe;
        const nextPartner = fresh(storedPartner?.key) ?? storedPartner;
        apply(nextMe, nextPartner);
        if (nextMe) sync.current.setSingles(nextMe.singles?.rank ?? null);
        const pair = nextMe && nextPartner ? combinedRank(nextMe, nextPartner) : null;
        if (pair) sync.current.setDoubles(pair.total);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [apply]);

  const chooseMe = useCallback(
    (p: PlayerEntry | null) => {
      apply(p, partner);
      sync.current.setSingles(p?.singles?.rank ?? null);
      const pair = p && partner ? combinedRank(p, partner) : null;
      if (pair) sync.current.setDoubles(pair.total);
    },
    [apply, partner]
  );
  const choosePartner = useCallback(
    (p: PlayerEntry | null) => {
      apply(me, p);
      const pair = me && p ? combinedRank(me, p) : null;
      sync.current.setDoubles(pair ? pair.total : null);
    },
    [apply, me]
  );

  const clear = useCallback(() => apply(null, null), [apply]);
  const pair = useMemo(() => (me && partner ? combinedRank(me, partner) : null), [me, partner]);
  return { me, partner, pair, chooseMe, choosePartner, clear };
}

export function rankSummary(p: PlayerEntry): string {
  const parts: string[] = [];
  if (p.singles) parts.push(`#${p.singles.rank} singles`);
  if (p.doubles) parts.push(`#${p.doubles.rank} doubles`);
  return parts.join(' · ');
}

/** Search box with a result list; picking a result calls onSelect. */
export function PlayerPicker({
  label,
  selected,
  onSelect,
  excludeKey,
}: {
  label: string;
  selected: PlayerEntry | null;
  onSelect: (p: PlayerEntry | null) => void;
  excludeKey?: string;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlayerEntry[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/player-search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        const data = (await response.json()) as { ok: boolean; results?: PlayerEntry[]; error?: string };
        setResults((data.results ?? []).filter((p) => p.key !== excludeKey));
        setError(data.ok ? null : data.error ?? 'Search failed.');
      } catch (err) {
        if ((err as Error).name !== 'AbortError') setError("Couldn't search right now.");
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, excludeKey]);

  if (selected) {
    return (
      <div className="pp-picked">
        <span className="pp-label">{label}</span>
        <span className="pp-picked-body">
          <strong>{selected.name}</strong>
          {selected.country ? <span className="pp-muted"> {selected.country}</span> : null}
          <span className="pp-muted"> · {rankSummary(selected)}</span>
        </span>
        <button type="button" className="pp-link" onClick={() => onSelect(null)}>
          Change
        </button>
      </div>
    );
  }
  return (
    <div className="pp-search">
      <label className="pp-label" htmlFor={`pp-${label}`}>
        {label}
      </label>
      <input
        id={`pp-${label}`}
        type="search"
        className="rank-input"
        placeholder="Search a name"
        autoComplete="off"
        autoCorrect="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && (
        <p role="alert" className="pp-note">
          {error}
        </p>
      )}
      {query.trim().length >= 2 && !searching && results.length === 0 && !error && <p className="pp-note">No ranked player matches &ldquo;{query.trim()}&rdquo;.</p>}
      {results.length > 0 && (
        <ul className="pp-results">
          {results.map((p) => (
            <li key={p.key}>
              <button
                type="button"
                className="pp-result"
                onClick={() => {
                  onSelect(p);
                  setQuery('');
                  setResults([]);
                }}
              >
                <span className="pp-result-name">
                  {p.name}
                  {p.country ? <span className="pp-muted"> {p.country}</span> : null}
                </span>
                <span className="pp-muted">{rankSummary(p)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

type BreakdownResponse = {
  ok: boolean;
  singles?: { listDate: string; rank: number | null; points: number | null; events: BreakdownEvent[] };
  doubles?: { listDate: string; rank: number | null; points: number | null; events: BreakdownEvent[] };
};

/** What a player's points are made of, and which results leave on which Monday. */
export function BreakdownCard({ player }: { player: PlayerEntry }) {
  const [data, setData] = useState<BreakdownResponse | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'error'>('loading');
  const [kind, setKind] = useState<Kind>(player.singles ? 'singles' : 'doubles');

  useEffect(() => {
    if (!player.atpId) {
      setState('none');
      return;
    }
    const controller = new AbortController();
    setState('loading');
    fetch(`/api/player-breakdown?id=${encodeURIComponent(player.atpId)}`, { signal: controller.signal })
      .then((r) => r.json() as Promise<BreakdownResponse>)
      .then((d) => {
        setData(d);
        setState(d.ok && (d.singles || d.doubles) ? 'ready' : 'none');
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') setState('error');
      });
    return () => controller.abort();
  }, [player.atpId]);

  const block = data?.[kind] ?? data?.singles ?? data?.doubles ?? null;
  const shownKind: Kind = data?.[kind] ? kind : data?.singles ? 'singles' : 'doubles';
  const today = new Date().toISOString().slice(0, 10);
  const drops = useMemo(() => (block ? projectDrops(block.events, today, 16).slice(0, 5) : []), [block, today]);
  const counting = useMemo(() => (block ? block.events.filter((e) => e.counts).sort((a, b) => a.dropDate.localeCompare(b.dropDate)) : []), [block]);

  if (state === 'loading') return <p className="pp-note">Loading ranking breakdown…</p>;
  if (state === 'error') return <p className="pp-note">Couldn&rsquo;t load the breakdown right now.</p>;
  if (state === 'none' || !block) return <p className="pp-note">No breakdown stored for {player.name} yet. It fills in with the weekly update.</p>;

  return (
    <div className="pp-breakdown">
      <div className="pp-breakdown-head">
        <strong>What&rsquo;s coming off</strong>
        {data?.singles && data?.doubles && (
          <span className="pp-tabs" role="tablist">
            {(['singles', 'doubles'] as Kind[]).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={shownKind === k} className={`pp-tab${shownKind === k ? ' pp-tab--on' : ''}`} onClick={() => setKind(k)}>
                {k === 'singles' ? 'Singles' : 'Doubles'}
              </button>
            ))}
          </span>
        )}
      </div>
      <p className="pp-note">
        {block.rank != null ? `#${block.rank}` : ''} {block.points != null ? `· ${block.points} pts` : ''} · list of {shortDate(block.listDate)}
      </p>
      {drops.length === 0 ? (
        <p className="pp-note">Nothing counting drops off in the next four months.</p>
      ) : (
        <ul className="pp-drops">
          {drops.map((d) => (
            <li key={d.dropDate} className="pp-drop">
              <span className="pp-drop-date">{shortDate(d.dropDate)}</span>
              <span className="pp-drop-body">
                {d.leaving.map((e) => `${e.name}${e.round ? ` (${e.round})` : ''} ${e.points}`).join(', ')}
              </span>
              <span className="pp-drop-net" title={d.replacedBy ? `Leaves ${d.leavingPoints}; your best idle results could replace about ${d.replacedBy}` : 'Nothing to replace it'}>
                {signed(-d.leavingPoints)}
                {d.replacedBy ? <span className="pp-muted"> ({signed(d.net)} if replaced)</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      <details className="pp-all">
        <summary>All counting results ({counting.length})</summary>
        <ul className="pp-drops">
          {counting.map((e) => (
            <li key={`${e.id}|${e.date}`} className="pp-drop">
              <span className="pp-drop-date">{shortDate(e.dropDate)}</span>
              <span className="pp-drop-body">
                {e.name}
                {e.round ? ` (${e.round})` : ''}
              </span>
              <span className="pp-drop-net">{e.points}</span>
            </li>
          ))}
        </ul>
        <p className="pp-note">Dates are the Monday each result leaves. Replacement is an estimate from results not currently counting.</p>
      </details>
    </div>
  );
}

/** Pair summary line for the rank bar / editor. */
export function pairLine(profile: Pick<PlayerProfile, 'me' | 'partner' | 'pair'>): string | null {
  if (!profile.me || !profile.partner || !profile.pair) return null;
  const { a, b, total } = profile.pair;
  const side = (n: string, r: ReturnType<typeof bestRank>) => (r ? `${n} #${r.rank}${r.from === 'doubles' ? ' (doubles)' : ''}` : n);
  return `Combined #${total} = ${side(profile.me.name.split(' ').slice(-1)[0], a)} + ${side(profile.partner.name.split(' ').slice(-1)[0], b)}`;
}
