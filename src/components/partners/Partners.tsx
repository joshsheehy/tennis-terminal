'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Board } from '@/lib/partners';
import type { PlayerCard, Side, Tag } from '@/lib/partners-core';
import type { PlayerEntry } from '@/lib/players';
import { rankSummary } from '@/components/swings/PlayerProfile';
import s from './Partners.module.css';

const LOGIN = '/login?next=/partners';

const weekLabel = (week: string) => new Date(`${week}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
// Deadlines are set in US Eastern time.
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
function timeLeft(iso: string | null): string {
  if (!iso) return 'closed';
  const hours = (Date.parse(iso) - Date.now()) / 36e5;
  if (hours <= 0) return 'closed';
  return hours < 48 ? `${Math.ceil(hours)}h left` : `${Math.floor(hours / 24)} days left`;
}
const sideLabel = (side: Side) => (side === 'deuce' ? 'Deuce side' : side === 'ad' ? 'Ad side' : 'Either side');
const rankLabel = (rank: number | null) => (rank == null ? 'Unranked' : `Best rank ${rank}`);
const record = (t: Tag) => `${t.name}: in ${t.made} of last ${t.of} years together`;

type Sheet =
  | { kind: 'post' }
  | { kind: 'claim' }
  | { kind: 'menu'; userId: string; name: string };

export default function Partners() {
  const [board, setBoard] = useState<Board | null>(null);
  const [week, setWeek] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const latest = useRef(0);
  const shown = useRef<string | null>(null);

  const load = useCallback(async (wanted: string | null) => {
    const mine = ++latest.current;
    try {
      const res = await fetch(`/api/partners${wanted ? `?week=${wanted}` : ''}`, { cache: 'no-store' });
      const data = (await res.json()) as { ok: boolean; board?: Board };
      if (mine !== latest.current) return; // an older answer for another week
      if (!data.ok || !data.board) throw new Error('load');
      setBoard(data.board);
      setWeek(data.board.week);
      shown.current = data.board.week;
    } catch {
      if (mine === latest.current) setError('Could not load. Check your connection and try again.');
    }
  }, []);

  useEffect(() => {
    void load(null);
    const again = () => document.visibilityState === 'visible' && void load(shown.current);
    window.addEventListener('pageshow', again);
    return () => window.removeEventListener('pageshow', again);
  }, [load]);

  /** Returns the refusal, if any, so a sheet can show it in place. */
  const act = useCallback(
    async (body: Record<string, unknown>): Promise<{ error: string; code?: string } | null> => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await fetch('/api/partners', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        if (res.status === 401) {
          window.location.assign(LOGIN);
          return null;
        }
        const data = (await res.json()) as { ok: boolean; error?: string; code?: string };
        await load(week);
        if (data.ok) return null;
        setError(data.error ?? 'Something went wrong.');
        return { error: data.error ?? 'Something went wrong.', code: data.code };
      } catch {
        setError('Could not reach the server.');
        return { error: 'Could not reach the server.' };
      } finally {
        setBusy(false);
      }
    },
    [load, week]
  );

  if (!board) return <p className={s.note}>{error ?? 'Loading…'}</p>;
  if (!board.week) return <p className={s.note}>No weeks are open for doubles entry right now.</p>;

  const label = weekLabel(board.week);
  const open = board.events.length > 0;
  /** Sign in first, then pick your name. */
  const join = () => (board.signedIn ? setSheet({ kind: 'claim' }) : window.location.assign(LOGIN));

  const askControl = (p: PlayerCard) => {
    if (p.status === 'askedYou') return <span className={s.askedYou}>Asked you</span>;
    const asked = p.status === 'asked';
    return (
      <button
        type="button"
        className={`${s.ask} ${asked ? s.asked : ''}`}
        disabled={busy}
        onClick={() => (p.id ? void act({ action: asked ? 'cancelAsk' : 'ask', week: board.week, userId: p.id }) : join())}
      >
        {asked ? 'Asked ✓' : 'Ask to play'}
      </button>
    );
  };

  return (
    <div className={s.root}>
      <div className={s.weeks}>
        {board.weeks.map((w) => (
          <button
            key={w.week}
            type="button"
            className={`${s.week} ${w.week === board.week ? s.weekOn : ''}`}
            aria-pressed={w.week === board.week}
            onClick={() => {
              setError(null);
              setNotice(null);
              void load(w.week);
            }}
          >
            <strong>{weekLabel(w.week)}</strong>
            <span>{w.mine === 'paired' ? 'Paired ✓' : w.asking ? `${w.asking} asking you` : w.mine === 'posted' ? 'Posted ✓' : `${w.looking} looking`}</span>
            <small>{timeLeft(w.closesAt)}</small>
          </button>
        ))}
      </div>

      {error && <p className={s.error} role="alert">{error}</p>}
      {notice && <p className={s.notice} role="status">{notice}</p>}

      {!board.me && (
        <button type="button" className={s.find} onClick={join}>
          + Find yourself to see who gets you in
        </button>
      )}

      {board.me && !board.pair && !board.myPost && open && (
        <section className={s.card}>
          <h2 className={s.cardTitle}>Need a partner for {label}?</h2>
          <p className={s.muted}>
            {board.savedEventIds.length
              ? `You have ${board.events.filter((e) => board.savedEventIds.includes(e.id)).map((e) => e.name).join(', ')} saved.`
              : 'Two taps, and you can remove it any time.'}
          </p>
          <button type="button" className={s.primary} onClick={() => setSheet({ kind: 'post' })}>
            I&apos;m looking
          </button>
        </section>
      )}

      {board.me && !board.pair && (board.myPost || board.requests.length > 0) && (
        <section className={`${s.card} ${s.looking}`}>
          {board.myPost && (
            <div className={s.row}>
              <div className={s.grow}>
                <h2 className={s.lookingTitle}>You&apos;re looking</h2>
                <p className={s.lookingWhere}>
                  {board.events.filter((e) => board.myPost!.eventIds.includes(e.id)).map((e) => e.name).join(', ')}
                  {board.myPost.side !== 'either' && ` · ${sideLabel(board.myPost.side)}`}
                </p>
              </div>
              <button type="button" className={s.textButton} onClick={() => setSheet({ kind: 'post' })}>
                Change
              </button>
              <button type="button" className={`${s.textButton} ${s.danger}`} disabled={busy} onClick={() => void act({ action: 'remove', week: board.week })}>
                Remove
              </button>
            </div>
          )}
          {board.requests.map((r) => (
            <div key={r.id} className={s.request}>
              <div className={s.row}>
                <div className={s.grow}>
                  <strong>{r.name} wants to play</strong>
                  <p className={s.muted}>
                    {rankLabel(r.rank)}
                    {r.tags[0]?.of ? ` · ${record(r.tags[0])}` : ''}
                  </p>
                </div>
                <button type="button" className={s.more} aria-label={`Report or block ${r.name}`} onClick={() => setSheet({ kind: 'menu', userId: r.userId, name: r.name })}>
                  ⋯
                </button>
              </div>
              <div className={s.pairButtons}>
                <button type="button" className={s.primary} disabled={busy} onClick={() => void act({ action: 'accept', requestId: r.id })}>
                  Accept
                </button>
                <button type="button" className={s.secondary} disabled={busy} onClick={() => void act({ action: 'decline', requestId: r.id })}>
                  No thanks
                </button>
              </div>
            </div>
          ))}
          {board.myPost && board.requests.length === 0 && <p className={s.muted}>We&apos;ll tell you when someone asks.</p>}
        </section>
      )}

      {board.pair && (
        <section className={`${s.card} ${s.paired}`}>
          <span className={s.check} aria-hidden="true">✓</span>
          <h2 className={s.pairedTitle}>You&apos;re playing with {board.pair.name}</h2>
          {board.pair.tags.filter((t) => t.of).map((t) => (
            <p key={t.id} className={s.muted}>{record(t)}</p>
          ))}
          {board.pair.closesAt && <p className={s.muted}>Doubles entry closes {dayLabel(board.pair.closesAt)}.</p>}
          <p className={s.muted}>Only the two of you can see this.</p>
          <div className={s.row}>
            <button type="button" className={`${s.textButton} ${s.danger}`} disabled={busy} onClick={() => void act({ action: 'unpair', week: board.week })}>
              Cancel pairing
            </button>
            <button type="button" className={s.textButton} onClick={() => setSheet({ kind: 'menu', userId: board.pair!.userId, name: board.pair!.name })}>
              Report or block
            </button>
          </div>
        </section>
      )}

      {!board.pair && board.players.length > 0 && (
        <>
          <div>
            <h2 className={s.listTitle}>{board.players.length} looking for {label}</h2>
            <p className={s.muted}>{board.me ? 'Tags: past years you would have got in together.' : 'Names show once you find yourself.'}</p>
          </div>
          <ul className={s.list}>
            {board.players.map((p, i) => (
              <li key={p.id ?? i} className={s.card}>
                <div className={s.row}>
                  <div className={s.grow}>
                    <strong className={s.name}>{p.name ?? rankLabel(p.rank)}</strong>
                    <p className={s.muted}>{p.name ? `${rankLabel(p.rank)} · ` : ''}{sideLabel(p.side)}</p>
                  </div>
                  {askControl(p)}
                  {p.id && (
                    <button type="button" className={s.more} aria-label={`Report or block ${p.name}`} onClick={() => setSheet({ kind: 'menu', userId: p.id!, name: p.name! })}>
                      ⋯
                    </button>
                  )}
                </div>
                <div className={s.tags}>
                  {p.tags.map((t) => (
                    <span key={t.id} className={`${s.tag} ${t.of ? ((t.made as number) / t.of >= 0.75 ? s.tagGood : s.tagWeak) : ''}`}>
                      {t.name}{t.of ? ` · ${t.made} of ${t.of}` : ''}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {!board.pair && !board.myPost && board.players.length === 0 && open && (
        <div className={s.empty}>
          <strong>Nobody has posted for {label} yet</strong>
          <p className={s.muted}>Post first. Players looking that week will see you.</p>
        </div>
      )}

      {board.me && (
        <p className={s.footer}>
          You&apos;re {board.me.name}{board.me.rank != null && ` · best rank ${board.me.rank}`}.{' '}
          <button type="button" className={s.inline} disabled={busy} onClick={() => window.confirm('Remove your name, posts and pairings from Find partner?') && void act({ action: 'release' })}>
            Not you?
          </button>
        </p>
      )}

      {board.admin && <Admin players={board.admin} busy={busy} onRemove={(userId) => void act({ action: 'removePlayer', userId })} />}

      {sheet?.kind === 'post' && (
        <PostSheet board={board} busy={busy} onClose={() => setSheet(null)} onPost={async (eventIds, side) => {
          if (!(await act({ action: 'post', week: board.week, eventIds, side }))) setSheet(null);
        }} />
      )}
      {sheet?.kind === 'claim' && <ClaimSheet busy={busy} act={act} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'menu' && (
        <Modal title={sheet.name} onClose={() => setSheet(null)}>
          <button type="button" className={s.secondary} onClick={async () => { if (!(await act({ action: 'report', userId: sheet.userId, reason: 'not_them' }))) setNotice('Reported, thanks. We will look into it.'); setSheet(null); }}>
            Report: this isn&apos;t really them
          </button>
          <button type="button" className={s.secondary} onClick={async () => { if (!(await act({ action: 'report', userId: sheet.userId, reason: 'abuse' }))) setNotice('Reported, thanks. We will look into it.'); setSheet(null); }}>
            Report: abusive behavior
          </button>
          <button type="button" className={`${s.secondary} ${s.danger}`} onClick={async () => { if (!(await act({ action: 'block', userId: sheet.userId }))) setNotice(`Blocked. You and ${sheet.name} will not see each other here.`); setSheet(null); }}>
            Block
          </button>
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={s.backdrop} onClick={onClose}>
      <div className={s.sheet} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className={s.row}>
          <h2 className={`${s.sheetTitle} ${s.grow}`}>{title}</h2>
          <button type="button" className={s.textButton} onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function PostSheet({ board, busy, onClose, onPost }: { board: Board; busy: boolean; onClose: () => void; onPost: (ids: string[], side: Side) => void }) {
  const [picked, setPicked] = useState<string[]>(board.myPost?.eventIds ?? board.savedEventIds);
  const [side, setSide] = useState<Side>(board.myPost?.side ?? 'either');
  return (
    <Modal title="Where would you play?" onClose={onClose}>
      <div className={s.cities}>
        {board.events.map((e) => {
          const on = picked.includes(e.id);
          return (
            <button key={e.id} type="button" aria-pressed={on} className={`${s.choice} ${on ? s.choiceOn : ''}`}
              onClick={() => setPicked(on ? picked.filter((id) => id !== e.id) : [...picked, e.id])}>
              <span>{e.name}</span>
              <small>{e.level} · closes {dayLabel(e.closesAt)}</small>
            </button>
          );
        })}
      </div>
      <p className={s.muted}>Your side (optional)</p>
      <div className={s.pairButtons}>
        {(['deuce', 'ad', 'either'] as const).map((v) => (
          <button key={v} type="button" aria-pressed={side === v} className={`${s.choice} ${side === v ? s.choiceOn : ''}`} onClick={() => setSide(v)}>
            {v === 'deuce' ? 'Deuce' : v === 'ad' ? 'Ad' : 'Either'}
          </button>
        ))}
      </div>
      <button type="button" className={s.primary} disabled={busy || !picked.length} onClick={() => onPost(picked, side)}>
        {picked.length ? 'Post' : 'Pick at least one city'}
      </button>
      <p className={`${s.muted} ${s.center}`}>It comes down by itself when doubles entry closes.</p>
    </Modal>
  );
}

function ClaimSheet({ busy, act, onClose }: {
  busy: boolean;
  act: (body: Record<string, unknown>) => Promise<{ error: string; code?: string } | null>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlayerEntry[]>([]);
  const [problem, setProblem] = useState<{ error: string; code?: string; key: string } | null>(null);
  const [reported, setReported] = useState(false);

  useEffect(() => {
    if (query.trim().length < 2) return setResults([]);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/player-search?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((r) => r.json() as Promise<{ results?: PlayerEntry[] }>)
        .then((d) => setResults(d.results ?? []))
        .catch(() => undefined);
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <Modal title="Who are you?" onClose={onClose}>
      <label className={s.label}>
        Your name
        <input className={s.input} type="search" autoComplete="off" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div className={s.results}>
        {results.map((p) => (
          <button key={p.key} type="button" className={s.result} disabled={busy}
            onClick={async () => {
              setReported(false);
              const failed = await act({ action: 'claim', key: p.key });
              if (failed) setProblem({ ...failed, key: p.key });
              else onClose();
            }}>
            <strong>{p.name}</strong>
            <span className={s.muted}>{p.country} · {rankSummary(p)}</span>
          </button>
        ))}
      </div>
      {problem && (
        <p className={s.error} role="alert">
          {problem.error}{' '}
          {problem.code === 'taken' && (reported ? 'Thanks, we will look into it.' : (
            <button type="button" className={s.inline} onClick={async () => { if (!(await act({ action: 'report', key: problem.key, reason: 'not_them' }))) setReported(true); }}>
              It&apos;s me, report it
            </button>
          ))}
        </p>
      )}
      <p className={s.muted}>
        Players looking for a partner can see your name and ranking. By picking a name you agree to the{' '}
        <Link href="/support#partner-rules">Find partner rules</Link>: it must be your own, and anyone who fakes a name or
        mistreats another player is removed. <Link href="/privacy">Privacy</Link>
      </p>
    </Modal>
  );
}

function Admin({ players, busy, onRemove }: { players: NonNullable<Board['admin']>; busy: boolean; onRemove: (userId: string) => void }) {
  const reported = players.filter((p) => p.reports > 0).length;
  return (
    <details className={s.card}>
      <summary>
        Manage players ({players.length}){reported > 0 && ` · ${reported} reported`}
      </summary>
      <p className={s.muted}>Only you see this.</p>
      {players.map((p) => (
        <div key={p.userId} className={s.row}>
          <div className={s.grow}>
            <strong>{p.name}</strong>
            <p className={s.muted}>{p.email}{p.reports > 0 && ` · ${p.reports} report${p.reports > 1 ? 's' : ''}${p.notThem ? ' (not them)' : ''}`}</p>
          </div>
          <button type="button" className={`${s.textButton} ${s.danger}`} disabled={busy} onClick={() => window.confirm(`Remove ${p.name}? They cannot sign up again.`) && onRemove(p.userId)}>
            Remove
          </button>
        </div>
      ))}
    </details>
  );
}
