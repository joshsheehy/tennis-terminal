'use client';

import { useState, type CSSProperties } from 'react';
import styles from './AskCards.module.css';
import { IconArrowUpRight, IconChevron } from './AskIcons';
import { levelInkClass } from '@/lib/level-ink';

// Cards drawn straight from the data the tools return, so numbers are never retyped by the AI and a table is always a
// table. The AI adds a few sentences of what matters on top.

const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const rankText = (r: number | null | undefined) => (r == null ? 'unranked' : `#${r}`);

type Tone = 'good' | 'mid' | 'bad' | 'none';

// ------------------------------------------------------------------ what you are defending (my_profile)
type TourData = {
  rank: number;
  points: number;
  counting_results: number;
  points_book: { result: string; points: number; drops: string }[];
  expiring_by_month: { month: string; points_expiring: number; points_left_if_no_new_results: number; projected_rank_if_no_new_results: number | null }[];
};
type ProfileData = { player: string; subject?: string; data_as_of: string; singles: TourData; doubles: TourData };

function DefendingCard({ data }: { data: ProfileData }) {
  const [tour, setTour] = useState<'doubles' | 'singles'>(data.doubles.points >= data.singles.points ? 'doubles' : 'singles');
  const t = data[tour];
  return (
    <section className={styles.card} aria-label={data.subject ? `Points ${data.subject} is defending` : 'Points you are defending'}>
      {data.subject ? <h4 className={styles.h}>{data.subject}</h4> : null}
      <div className={styles.seg} role="tablist" aria-label="Tour">
        {(['doubles', 'singles'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tour === k} className={tour === k ? styles.segOn : ''} onClick={() => setTour(k)}>
            {k === 'doubles' ? 'Doubles' : 'Singles'}
            <span>{rankText(data[k].rank)}</span>
          </button>
        ))}
      </div>

      <div className={styles.hero}>
        <div className={styles.heroNum}>
          {t.points}
          <span>points</span>
        </div>
        <div className={styles.heroMeta}>
          <strong>{rankText(t.rank)}</strong>
          <span>
            {t.counting_results} results count · as of {shortDate(data.data_as_of)}
          </span>
        </div>
      </div>

      <h4 className={styles.h}>If you add nothing</h4>
      {t.expiring_by_month.length === 0 ? (
        <p className={styles.empty}>Nothing drops in the next year.</p>
      ) : (
        <ul className={styles.drops}>
          <li className={`${styles.drop} ${styles.dropHead}`} aria-hidden="true">
            <span>Month</span>
            <span>Points left</span>
            <span>Drops</span>
            <span>Rank</span>
          </li>
          {t.expiring_by_month.map((m) => {
            const big = t.points > 0 && m.points_expiring / t.points >= 0.2;
            const share = Math.max(3, Math.round((m.points_left_if_no_new_results / Math.max(1, t.points)) * 100));
            return (
              <li key={m.month} className={`${styles.drop} ${big ? styles.dropBig : ''}`}>
                <span className={styles.dropMonth}>{monthLabel(m.month)}</span>
                <span className={styles.dropLeft}>
                  <span className={styles.track}>
                    <span className={styles.fill} style={{ width: `${share}%` }} />
                  </span>
                  <b>{m.points_left_if_no_new_results}</b>
                </span>
                <span className={styles.dropChip}>−{m.points_expiring}</span>
                <span className={styles.dropRank}>{rankText(m.projected_rank_if_no_new_results)}</span>
              </li>
            );
          })}
        </ul>
      )}

      <details className={styles.more}>
        <summary>
          <span>Every result that counts</span>
          <em>{t.points_book.length}</em>
          <IconChevron size={16} />
        </summary>
        <ul className={styles.book}>
          {t.points_book.map((r) => (
            <li key={`${r.result}-${r.drops}`}>
              <span className={styles.bookResult}>{r.result}</span>
              <span className={styles.bookDrops}>drops {shortDate(r.drops)}</span>
              <b>{r.points}</b>
            </li>
          ))}
        </ul>
      </details>
      <p className={styles.foot}>The best 18 results count, and points drop 53 weeks after the tournament week. Ranks are estimates.</p>
    </section>
  );
}

// ------------------------------------------------------------------ what you would get into (entry_check)
/** In how many of the last seasons on record this ranking would have got in, with each season's real cut. */
type Record5 = { made: number; of: number; seasons: { year: number; cut: number; got_in: boolean }[] };
type Side = {
  verdict: string;
  against_latest_cut: string;
  main_draw_record?: Record5 | null;
  main_or_qualifying_record?: Record5 | null;
  entry_record?: Record5 | null;
};
type Cuts = { singles_main?: number; singles_qualifying?: number; doubles?: number; doubles_qualifying?: number };
type EntryRow = {
  week_of: string;
  name: string;
  country: string | null;
  level: string;
  surface: string;
  calendar: string;
  singles: Side | null;
  doubles: Side | null;
  next_deadline: { draw: string; date: string; days_left: number } | null;
  cuts_by_season?: Record<string, Cuts>;
  page_url: string;
};
type EntryData = {
  tournament_asked?: string; window: string; sort?: string; filter?: string; events_total: number; events_before_filter?: number; events: EntryRow[]; projected_events?: number };

/** Green when the ranking got in at least 3 times in 4, amber from about a third, red below that. */
const recordTone = (r: Record5): Tone => (r.made / r.of >= 0.75 ? 'good' : r.made / r.of >= 0.35 ? 'mid' : 'bad');
const ofText = (r: Record5) => `${r.made} of ${r.of}`;

/**
 * The plain fact for an event whose real cut for ITS OWN season is already known: did this ranking make it?
 * (Upcoming events have no such cut yet, so they show how many past seasons the ranking would have got in.)
 */
function fact(text: string, eventYear: string, cuts: Record<string, Cuts> | undefined, side: 'singles' | 'doubles'): { label: string; tone: Tone; cut: number | null } | null {
  const year = /\((\d{4})\)/.exec(text)?.[1];
  if (!year || year !== eventYear) return null;
  const c = cuts?.[year];
  if (side === 'doubles') {
    if (text.startsWith('would have got in')) return { label: 'Got in', tone: 'good', cut: c?.doubles ?? null };
    if (text.startsWith('would have made doubles qual')) return { label: 'Made qualifying', tone: 'mid', cut: c?.doubles_qualifying ?? null };
    return { label: 'Missed', tone: 'bad', cut: c?.doubles_qualifying ?? c?.doubles ?? null };
  }
  if (text.startsWith('would have made main')) return { label: 'Made main draw', tone: 'good', cut: c?.singles_main ?? null };
  if (text.startsWith('would have made qual')) return { label: 'Made qualifying', tone: 'mid', cut: c?.singles_qualifying ?? null };
  return { label: 'Missed', tone: 'bad', cut: c?.singles_qualifying ?? c?.singles_main ?? null };
}

/** One dot per season, oldest to newest: filled = the ranking would have got in. Hover or long-press shows the cut. */
function Dots({ r }: { r: Record5 }) {
  return (
    <span className={styles.dots} aria-hidden="true">
      {[...r.seasons].reverse().map((s) => (
        <i key={s.year} className={s.got_in ? styles.dotOn : styles.dotOff} title={`${s.year}: cut ${s.cut}, ${s.got_in ? 'you would have got in' : 'you would have missed'}`} />
      ))}
    </span>
  );
}

function Stat({ label, rec }: { label: string; rec: Record5 | null | undefined }) {
  const tone: Tone = rec ? recordTone(rec) : 'none';
  return (
    <div className={`${styles.stat} ${styles[tone]}`} role="group" aria-label={`${label}: ${rec ? `${ofText(rec)} seasons` : 'no cut on record'}`}>
      <span className={styles.statLabel}>{label}</span>
      {rec ? <Dots r={rec} /> : <span className={styles.noCut}>no cut yet</span>}
      <span className={styles.statValue}>
        {rec ? ofText(rec) : '–'}
        {rec && rec.of < 3 ? <em>only {rec.of} yr</em> : null}
      </span>
    </div>
  );
}

function FactStat({ label, f }: { label: string; f: { label: string; tone: Tone; cut: number | null } }) {
  return (
    <div className={`${styles.stat} ${styles[f.tone]}`}>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.factValue}>{f.label}</span>
      <span className={styles.factSub}>{f.cut != null ? `real cut ${f.cut}` : 'real cut on record'}</span>
    </div>
  );
}

const FILTER_LABEL: Record<string, string> = {
  singles_main_draw: 'Singles main draw only',
  singles_qualifying_or_better: 'Singles main draw or qualifying',
  doubles_in: 'Doubles entry only',
};

type Pill = { label: string; text: string; tone: Tone };

/** The few facts a list row needs, one short pill each, limited to the side the player asked about. */
function pillsFor(e: EntryRow, played: boolean, fs: ReturnType<typeof fact>, fd: ReturnType<typeof fact>, filter: string | undefined): Pill[] {
  const wantSingles = filter !== 'doubles_in';
  const wantDoubles = !filter || filter === 'doubles_in';
  const out: Pill[] = [];
  const rec = (label: string, r: Record5 | null | undefined) => {
    if (r) out.push({ label, text: ofText(r), tone: recordTone(r) });
  };
  if (wantSingles && e.singles) {
    if (played && fs) out.push({ label: 'Singles', text: fs.label, tone: fs.tone });
    else if (filter === 'singles_main_draw') rec('Main draw', e.singles.main_draw_record);
    else if (filter === 'singles_qualifying_or_better') rec('Quali or better', e.singles.main_or_qualifying_record);
    else {
      rec('Main', e.singles.main_draw_record);
      rec('Quali', e.singles.main_or_qualifying_record);
    }
  }
  if (wantDoubles && e.doubles) {
    if (played && fd) out.push({ label: 'Doubles', text: fd.label, tone: fd.tone });
    else {
      const qual = Boolean(e.doubles.main_or_qualifying_record);
      rec(qual ? 'Dbls main' : 'Doubles', e.doubles.entry_record);
      if (qual) rec('Dbls quali', e.doubles.main_or_qualifying_record);
    }
  }
  return out;
}

function EventRow({ e, byDeadline, compact, filter }: { e: EntryRow; byDeadline: boolean; compact: boolean; filter?: string }) {
  const year = e.week_of.slice(0, 4);
  const fs = e.singles ? fact(e.singles.against_latest_cut, year, e.cuts_by_season, 'singles') : null;
  const fd = e.doubles ? fact(e.doubles.against_latest_cut, year, e.cuts_by_season, 'doubles') : null;
  const played = Boolean(fs || fd);
  const dl = e.next_deadline;
  const urgent = dl ? dl.days_left <= 2 : false;
  // ATP 500s hold a doubles qualifying draw: show it beside the main draw, two tiles to a row
  // also when the event counts as played on singles alone: without a doubles result, both records still show
  const dblQual = !fd && Boolean(e.doubles?.main_or_qualifying_record);
  const count = played
    ? (e.singles ? 1 : 0) + (e.doubles ? (dblQual ? 2 : 1) : 0)
    : (e.singles ? 2 : 0) + (e.doubles ? (dblQual ? 2 : 1) : 0);
  const cols = count === 4 ? 2 : count;
  return (
    <li className={styles.event}>
      <div className={styles.eventTop}>
        <a className={styles.eventName} href={e.page_url} target="_blank" rel="noreferrer">
          {e.name}
          <IconArrowUpRight size={14} />
        </a>
        <span className={styles.eventDate}>{shortDate(e.week_of)}</span>
      </div>
      <div className={styles.eventMeta}>
        <span>
          <span className={levelInkClass(e.level)}>{e.level.replace('Challenger', 'CH')}</span> · {e.surface}
        </span>
        {e.calendar !== 'published' ? <em className={styles.tag}>date from last year</em> : null}
        {dl ? (
          <span className={`${styles.closes} ${urgent ? styles.urgent : ''}`}>
            {byDeadline ? 'Closes' : 'Entry closes'} {shortDate(dl.date)} · {dl.days_left === 0 ? 'today' : dl.days_left === 1 ? '1 day' : `${dl.days_left} days`}
          </span>
        ) : null}
      </div>
      {compact ? (
        <div className={styles.pills}>
          {pillsFor(e, played, fs, fd, filter).map((p) => (
            <span key={p.label} className={`${styles.pill} ${styles[p.tone]}`}>
              {p.label} <b>{p.text}</b>
            </span>
          ))}
          {pillsFor(e, played, fs, fd, filter).length === 0 ? <span className={styles.noCut}>no cut on record yet</span> : null}
        </div>
      ) : cols > 0 ? (
        <div className={styles.stats} style={{ '--cols': cols } as CSSProperties}>
          {played ? (
            <>
              {e.singles && fs ? <FactStat label="Singles" f={fs} /> : e.singles ? <Stat label="Singles" rec={e.singles.main_or_qualifying_record} /> : null}
              {e.doubles && fd ? <FactStat label="Doubles" f={fd} /> : e.doubles ? <Stat label={dblQual ? 'Dbls main' : 'Doubles'} rec={e.doubles.entry_record} /> : null}
              {e.doubles && dblQual ? <Stat label="Dbls quali" rec={e.doubles.main_or_qualifying_record} /> : null}
            </>
          ) : (
            <>
              {e.singles ? <Stat label="Main" rec={e.singles.main_draw_record} /> : null}
              {e.singles ? <Stat label="Quali" rec={e.singles.main_or_qualifying_record} /> : null}
              {e.doubles ? <Stat label={dblQual ? 'Dbls main' : 'Doubles'} rec={e.doubles.entry_record} /> : null}
              {e.doubles && dblQual ? <Stat label="Dbls quali" rec={e.doubles.main_or_qualifying_record} /> : null}
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

function EntriesCard({ data }: { data: EntryData }) {
  const [all, setAll] = useState(false);
  // one named event gets the full tiles; a list stays calm: five compact rows, the rest on request
  const single = Boolean(data.tournament_asked) && data.events_total === 1;
  const preview = single ? 10 : 5;
  const rows = all ? data.events : data.events.slice(0, preview);
  const byDeadline = data.sort === 'deadline';
  const [from, to] = data.window.split(' to ');
  return (
    <section className={styles.card} aria-label="Events">
      {/* one named event needs no "1 event" heading, and its search window means nothing to the player */}
      {data.tournament_asked && data.events_total === 1 ? null : (
        <header className={styles.cardHead}>
          <div>
            <strong>
              {data.events_total} {data.events_total === 1 ? 'event' : 'events'}
            </strong>
            {data.tournament_asked ? null : (
              <span>
                {shortDate(from)} – {shortDate(to)}
              </span>
            )}
          </div>
          <div className={styles.tags}>
            {data.filter ? <span className={styles.filterTag}>{FILTER_LABEL[data.filter] ?? data.filter}</span> : null}
            {byDeadline ? <span className={styles.filterTag}>Soonest deadline first</span> : null}
          </div>
        </header>
      )}

      {data.events.length === 0 ? <p className={styles.empty}>Nothing matched. Try a wider window.</p> : null}
      {data.events.length > 0 ? (
        <ul className={styles.events}>
          {rows.map((e) => (
            <EventRow key={`${e.week_of}-${e.name}`} e={e} byDeadline={byDeadline} compact={!single} filter={data.filter} />
          ))}
        </ul>
      ) : null}
      {data.events.length > preview ? (
        <button className={styles.moreBtn} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${data.events.length}`}
        </button>
      ) : null}

      {single ? (
        <div className={styles.legend}>
          <span className={styles.legendDots} aria-hidden="true">
            <i className={styles.dotOn} />
            <i className={styles.dotOff} />
          </span>
          <p>
            One dot per past season, oldest to newest: <b>filled</b> means your ranking would have got in at that event&apos;s real cut. <b>Quali</b> means at least qualifying.
          </p>
        </div>
      ) : (
        <p className={styles.legendLine}>
          Each number is how many of the last 5 years your ranking would have got in.
          {data.projected_events ? ` ${data.projected_events} events use last season's dates.` : ''}
        </p>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ picker
export function AskCard({ tool, data }: { tool: string; data: unknown }) {
  if (tool === 'my_profile' || tool === 'player_profile') return <DefendingCard data={data as ProfileData} />;
  if (tool === 'entry_check') return <EntriesCard data={data as EntryData} />;
  return null;
}
