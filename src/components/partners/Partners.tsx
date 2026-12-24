'use client';

import { useKeyboardInset } from '@/lib/use-keyboard-inset';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Board } from '@/lib/partners';
import type { PlayerCard, Season, Side, Tag } from '@/lib/partners-core';
import type { PlayerEntry } from '@/lib/players';
import { rankSummary } from '@/components/swings/PlayerProfile';
import NotifyPrompt from './NotifyPrompt';
import s from './Partners.module.css';

const LOGIN = '/login?next=/partners';

const weekLabel = (week: string) => new Date(`${week}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
// Deadlines are set in US Eastern time.
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });

/** The groups a week's events are listed in, biggest first. */
const GROUPS: Array<{ name: string; test: RegExp }> = [
  { name: 'Grand Slam', test: /^grand slam/i },
  { name: 'ATP', test: /^atp/i },
  { name: 'Challenger', test: /^challenger/i },
  { name: 'ITF', test: /^itf/i },
];
const grouped = (events: Board['events']) =>
  GROUPS.map((g) => ({ ...g, events: events.filter((e) => g.test.test(e.level)) })).filter((g) => g.events.length);

const closes = (e: Board['events'][number]) =>
  e.entry === 'onsite' ? 'sign in on site' : `${e.entry === 'approx' ? 'closes about' : 'closes'} ${dayLabel(e.closesAt)}`;

/** One line of closing dates for a week, one per level. */
function closingLine(events: Board['events']): string {
  return grouped(events)
    .map((g) => {
      const e = [...g.events].sort((a, b) => a.closesAt.localeCompare(b.closesAt))[0];
      if (e.entry === 'onsite') return `${g.name} on site`;
      const day = new Date(e.closesAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
      return `${g.name} ${e.entry === 'approx' ? 'about ' : ''}${day}`;
    })
    .join(' · ');
}
const sideLabel = (side: Side) => (side === 'deuce' ? 'Deuce side' : side === 'ad' ? 'Ad side' : 'Either side');
const rankLabel = (rank: number | null) => (rank == null ? 'Unranked' : `Best rank ${rank}`);
const record = (t: Tag) =>
  `${t.name}: ${t.qualifying ? 'main draw ' : ''}in ${t.made} of last ${t.of} years together${t.qualifying ? `, qualifying ${t.qualifying.made} of ${t.qualifying.of}` : ''}`;
const share = (r: { made: number | null; of: number | null } | undefined) => (r?.of ? (r.made as number) / r.of : -1);
const tagText = (t: Tag) =>
  !t.of && !t.qualifying ? t.name
  : !t.qualifying ? `${t.name} · in ${t.made} of ${t.of} years`
  : `${t.name} · ${t.of ? `main ${t.made} of ${t.of} · ` : ''}qualies ${t.qualifying.made} of ${t.qualifying.of}`;

type Sheet =
  | { kind: 'player'; userId: string }
  | { kind: 'post' }
  | { kind: 'claim' }
  | { kind: 'menu'; userId: string; name: string }
  | { kind: 'remove'; userId: string; name: string };

export default function Partners() {
  const [board, setBoard] = useState<Board | null>(null);
  const [week, setWeek] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const latest = useRef(0);
  const shown = useRef<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);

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

  // Keep the chosen week in view: the timeline runs the whole season.
  useEffect(() => {
    const row = strip.current;
    const on = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.clientWidth) / 2;
  }, [week]);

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
  const months = [...new Set(board.weeks.map((w) => w.week.slice(0, 7)))];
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
        {asked ? 'Asked ✓' : 'Ask'}
      </button>
    );
  };

  return (
    <div className={s.root}>
      {board.me && (
        <div className={s.row}>
          <p className={`${s.muted} ${s.grow}`}>
            <strong>{board.me.name}</strong>
            {board.me.rank != null && ` · #${board.me.rank}`}
          </p>
          <button type="button" className={s.change} disabled={busy} onClick={() => setSheet({ kind: 'claim' })}>
            Change
          </button>
        </div>
      )}

      {/* The Builder's season timeline: a bar for how many are looking, a ring on your weeks, a dot if asked. */}
      <div className={s.timeline} ref={strip} aria-label="Weeks">
        {months.map((m) => (
          <div key={m} className={s.tlMonth}>
            <span className={s.tlLabel}>
              {monthLabel(m)}
              {m.slice(0, 4) !== months[0].slice(0, 4) && ` ’${m.slice(2, 4)}`}
            </span>
            <div className={s.tlWeeks}>
              {board.weeks.filter((w) => w.week.startsWith(m)).map((w) => {
                const status = w.mine === 'paired' ? ', you are paired' : w.asking ? ', someone is asking you' : w.mine === 'posted' ? ', you posted' : '';
                return (
                  <button
                    key={w.week}
                    type="button"
                    className={`${s.tlWeek} ${w.week === board.week ? s.tlOn : ''} ${w.mine ? s.tlMine : ''}`}
                    aria-pressed={w.week === board.week}
                    aria-label={`Week of ${weekLabel(w.week)}, ${w.looking} looking${status}`}
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      void load(w.week);
                    }}
                  >
                    <span className={`${s.tlBar} ${w.looking ? s.tlBusy : ''}`} style={{ height: w.looking ? Math.min(18, 5 + w.looking * 3) : 3 }} />
                    <span className={s.tlDay}>{Number(w.week.slice(8))}</span>
                    {w.asking > 0 && <span className={s.tlAsk} />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div>
        <h2 className={s.weekTitle}>Week of {label}</h2>
        {open && <p className={s.closing}>Enter by: {closingLine(board.events)}</p>}
      </div>

      {error && <p className={s.error} role="alert">{error}</p>}
      {notice && <p className={s.notice} role="status">{notice}</p>}

      {board.me && <NotifyPrompt />}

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
                <h2 className={s.lookingTitle}>Looking for a partner</h2>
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
                  <button type="button" className={s.who} onClick={() => setSheet({ kind: 'player', userId: r.userId })}>
                    <strong>{r.name} wants to play</strong> <span aria-hidden="true">›</span>
                  </button>
                  <p className={s.muted}>
                    {r.team != null && <strong className={s.team}>Team #{r.team} · </strong>}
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
        </section>
      )}

      {board.pair && (
        <section className={`${s.card} ${s.paired}`}>
          <span className={s.check} aria-hidden="true">✓</span>
          <h2 className={s.pairedTitle}>You&apos;re playing with {board.pair.name}</h2>
          {board.pair.team != null && <p className={s.muted}><strong className={s.team}>Team #{board.pair.team}</strong></p>}
          {board.pair.tags.filter((t) => t.of).map((t) => (
            <p key={t.id} className={s.muted}>{record(t)}</p>
          ))}
          {open && <p className={s.muted}>Enter by: {closingLine(board.events.filter((e) => board.pair!.eventIds.includes(e.id)))}</p>}
          <button type="button" className={s.textButton} onClick={() => setSheet({ kind: 'player', userId: board.pair!.userId })}>
            See past cuts
          </button>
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
            <p className={s.muted}>{board.me ? 'Tap a name to see if you would get in together.' : 'Names show once you find yourself.'}</p>
          </div>
          <ul className={s.list}>
            {board.players.map((p, i) => (
              <li key={p.id ?? i} className={s.card}>
                <div className={s.row}>
                  <div className={s.grow}>
                    {p.id ? (
                      <button type="button" className={s.who} onClick={() => setSheet({ kind: 'player', userId: p.id! })}>
                        <strong className={s.name}>{p.name}</strong> <span aria-hidden="true">›</span>
                      </button>
                    ) : (
                      <strong className={s.name}>{p.name ?? rankLabel(p.rank)}</strong>
                    )}
                    <p className={s.muted}>
                      {p.team != null && <strong className={s.team}>Team #{p.team} · </strong>}
                      {p.name ? `${p.team != null && p.rank != null ? `#${p.rank}` : rankLabel(p.rank)} · ` : ''}{sideLabel(p.side)}
                    </p>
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
                    <span key={t.id} className={`${s.tag} ${t.of || t.qualifying ? (Math.max(share(t), share(t.qualifying)) >= 0.75 ? s.tagGood : s.tagWeak) : ''}`}>
                      {tagText(t)}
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

      {board.admin && <Admin players={board.admin} busy={busy} onRemove={(userId, name) => setSheet({ kind: 'remove', userId, name })} />}

      {sheet?.kind === 'player' && (
        <PlayerSheet board={board} userId={sheet.userId} busy={busy} act={act} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'post' && (
        <PostSheet board={board} busy={busy} onClose={() => setSheet(null)} onPost={async (eventIds, side) => {
          if (!(await act({ action: 'post', week: board.week, eventIds, side }))) setSheet(null);
        }} />
      )}
      {sheet?.kind === 'claim' && (
        <ClaimSheet
          current={board.me?.name ?? null}
          hasPosts={board.weeks.some((w) => w.mine)}
          busy={busy}
          act={act}
          onClose={() => setSheet(null)}
          onDone={(message) => {
            setSheet(null);
            setNotice(message);
            window.scrollTo({ top: 0 });
          }}
        />
      )}
      {sheet?.kind === 'remove' && (
        <Modal title={`Remove ${sheet.name}?`} onClose={() => setSheet(null)}>
          <p className={s.muted}>Their posts and pairings go, and that account cannot sign up again.</p>
          <button type="button" className={s.primary} disabled={busy} onClick={async () => { await act({ action: 'removePlayer', userId: sheet.userId }); setSheet(null); }}>
            Remove
          </button>
          <button type="button" className={s.secondary} onClick={() => setSheet(null)}>Cancel</button>
        </Modal>
      )}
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
  const keyboardInset = useKeyboardInset();
  return (
    <div className={s.backdrop} style={keyboardInset ? { paddingBottom: keyboardInset } : undefined} onClick={onClose}>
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

/** One year's cut in a two-draw table, marked in or out for this team. */
function Cut({ season, team }: { season: Season | undefined; team: number }) {
  if (!season) return <span className={s.muted}>No record</span>;
  return (
    <>
      <span className={season.gotIn ? s.in : s.out}>{season.gotIn ? '✓' : '✕'} #{season.cut}</span>
      <small className={s.alts}>{season.gotIn ? 'in' : `out by ${team - season.cut}`}{season.alts ? ` · alternates to #${season.alts}` : ''}</small>
    </>
  );
}

/** One player up close: the team number, and every past doubles cut it is measured against. Real cuts only. */
function PlayerSheet({ board, userId, busy, act, onClose }: {
  board: Board;
  userId: string;
  busy: boolean;
  act: (body: Record<string, unknown>) => Promise<{ error: string; code?: string } | null>;
  onClose: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  // Read from the board each time, so asking or cancelling shows here at once.
  const request = board.requests.find((r) => r.userId === userId);
  const card = board.players.find((p) => p.id === userId);
  const pair = board.pair?.userId === userId ? board.pair : null;
  const who = request ?? pair ?? card;
  if (!who?.name) return null; // they took the post down while this was open
  const send = async (body: Record<string, unknown>, done?: boolean) => {
    const failed = await act(body);
    setProblem(failed?.error ?? null);
    if (!failed && done) onClose();
  };
  const theirRank = who.rank;
  const myRank = board.me?.rank ?? null;
  const team = who.team ?? null;
  const asked = card?.status === 'asked';

  return (
    <Modal title={who.name} onClose={onClose}>
      <p className={s.muted}>{rankLabel(theirRank)}{card && ` · ${sideLabel(card.side)}`}</p>
      <div className={s.teamBox}>
        {team == null ? (
          <p className={s.muted}>No team ranking: {myRank == null ? 'you have' : 'they have'} no ranking yet, so past cuts can&apos;t be compared.</p>
        ) : (
          <>
            <strong className={s.teamBig}>Team #{team}</strong>
            <p className={s.muted}>Your #{myRank} + their #{theirRank}. Lower is better.</p>
          </>
        )}
      </div>
      {who.tags.map((t) => {
        const event = board.events.find((e) => e.id === t.id);
        return (
          <section key={t.id} className={s.cuts}>
            <h3 className={s.cutsName}>{t.name}</h3>
            {event && <p className={s.muted}>{event.level} · {closes(event)}</p>}
            {t.qualifying ? (
              <>
                <p className={s.verdict}>
                  {t.of ? `Main draw: in ${t.made} of the last ${t.of} years. ` : ''}Qualifying: in {t.qualifying.made} of {t.qualifying.of}.
                </p>
                <table className={s.table}>
                  <thead>
                    <tr><th scope="col">Year</th><th scope="col">Main draw</th><th scope="col">Qualifying</th></tr>
                  </thead>
                  <tbody>
                    {[...new Set([...(t.seasons ?? []), ...t.qualifying.seasons].map((y) => y.year))].sort((a, b) => b - a).map((year) => (
                      <tr key={year}>
                        <th scope="row">{year}</th>
                        <td><Cut season={t.seasons?.find((y) => y.year === year)} team={team as number} /></td>
                        <td><Cut season={t.qualifying!.seasons.find((y) => y.year === year)} team={team as number} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className={s.muted}>The number is the last team that got in. Your team is #{team}.</p>
              </>
            ) : t.seasons?.length ? (
              <>
                <p className={s.verdict}>You two would have got in {t.made} of the last {t.of} years.</p>
                <table className={s.table}>
                  <thead>
                    <tr><th scope="col">Year</th><th scope="col">Last team in</th><th scope="col">Team #{team}</th></tr>
                  </thead>
                  <tbody>
                    {t.seasons.map((y) => (
                      <tr key={y.year}>
                        <th scope="row">{y.year}</th>
                        <td>#{y.cut}{y.alts && <small className={s.alts}>alternates to #{y.alts}</small>}</td>
                        <td className={y.gotIn ? s.in : s.out}>{y.gotIn ? '✓ In' : `✕ Out by ${(team as number) - y.cut}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              team != null && <p className={s.muted}>No past doubles cut on record here.</p>
            )}
            {event && <Link className={s.pageLink} href={`/tournaments/${event.slug}?year=${board.week!.slice(0, 4)}&from=%2Fpartners`}>Full tournament page ›</Link>}
          </section>
        );
      })}
      <p className={s.muted}>These are past years, not a prediction.</p>
      {problem && <p className={s.error} role="alert">{problem}</p>}
      {request ? (
        <div className={s.pairButtons}>
          <button type="button" className={s.primary} disabled={busy} onClick={() => void send({ action: 'accept', requestId: request.id }, true)}>Accept</button>
          <button type="button" className={s.secondary} disabled={busy} onClick={() => void send({ action: 'decline', requestId: request.id }, true)}>No thanks</button>
        </div>
      ) : card && !pair ? (
        <>
          <button type="button" className={asked ? s.secondary : s.primary} disabled={busy}
            onClick={() => void send({ action: asked ? 'cancelAsk' : 'ask', week: board.week, userId })}>
            {asked ? 'Cancel request' : 'Ask to play'}
          </button>
          <p className={`${s.muted} ${s.center}`}>
            {asked
              ? 'Asked. Waiting for their answer.'
              : 'They are told you asked. If they say yes you are paired, and only you two see it.'}
          </p>
        </>
      ) : null}
    </Modal>
  );
}

function PostSheet({ board, busy, onClose, onPost }: { board: Board; busy: boolean; onClose: () => void; onPost: (ids: string[], side: Side) => void }) {
  const [picked, setPicked] = useState<string[]>(board.myPost?.eventIds ?? board.savedEventIds);
  const [side, setSide] = useState<Side>(board.myPost?.side ?? 'either');
  const [showItf, setShowItf] = useState(false);
  return (
    <Modal title="Where would you play?" onClose={onClose}>
      {grouped(board.events).map((g) => {
        // ITF weeks run to many events, so they stay folded unless one is already chosen.
        const folded = g.name === 'ITF' && board.events.length > g.events.length && !showItf && !g.events.some((e) => picked.includes(e.id));
        return (
          <div key={g.name} className={s.group}>
            <h3 className={s.groupTitle}>{g.name}</h3>
            {folded ? (
              <button type="button" className={s.secondary} onClick={() => setShowItf(true)}>Show ITF ({g.events.length})</button>
            ) : (
              <div className={s.cities}>
                {g.events.map((e) => {
                  const on = picked.includes(e.id);
                  return (
                    <button key={e.id} type="button" aria-pressed={on} className={`${s.choice} ${on ? s.choiceOn : ''}`}
                      onClick={() => setPicked(on ? picked.filter((id) => id !== e.id) : [...picked, e.id])}>
                      <span>{e.name}</span>
                      <small>{e.level} · {closes(e)}</small>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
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
      <p className={`${s.muted} ${s.center}`}>It comes down by itself once entry closes.</p>
    </Modal>
  );
}

function ClaimSheet({ current, hasPosts, busy, act, onClose, onDone }: {
  /** The name held now, when changing it. */
  current: string | null;
  hasPosts: boolean;
  busy: boolean;
  act: (body: Record<string, unknown>) => Promise<{ error: string; code?: string } | null>;
  onClose: () => void;
  onDone: (notice: string | null) => void;
}) {
  const [leaving, setLeaving] = useState(false);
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
    <Modal title={current ? 'Change your name' : 'Who are you?'} onClose={onClose}>
      {current && (
        <p className={s.muted}>
          You&apos;re {current}. Pick the right name to switch.
          {hasPosts && ' Your posts and any pairing under the old name come down.'}
        </p>
      )}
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
              else onDone(current && current !== p.name ? `Done. You're ${p.name} now.` : null);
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
      {current && (
        <button type="button" className={`${s.textButton} ${s.danger}`} disabled={busy}
          onClick={async () => {
            if (!leaving) return setLeaving(true);
            if (!(await act({ action: 'release' }))) onDone('You are off Find partner.');
          }}>
          {leaving ? 'Tap again to remove your name, posts and pairings' : 'Remove me from Find partner'}
        </button>
      )}
    </Modal>
  );
}

function Admin({ players, busy, onRemove }: { players: NonNullable<Board['admin']>; busy: boolean; onRemove: (userId: string, name: string) => void }) {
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
          <button type="button" className={`${s.textButton} ${s.danger}`} disabled={busy} onClick={() => onRemove(p.userId, p.name)}>
            Remove
          </button>
        </div>
      ))}
    </details>
  );
}
