'use client';

import { useState } from 'react';
import styles from './AskCards.module.css';

// Tables drawn straight from the data the tools return, so numbers are never retyped by the AI and a table is
// always a table. The AI adds a few sentences of what matters on top.

const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const rankText = (r: number | null | undefined) => (r == null ? 'unranked' : `#${r}`);

// ------------------------------------------------------------------ what you are defending (my_profile)
type TourData = {
  rank: number;
  points: number;
  counting_results: number;
  points_book: { result: string; points: number; drops: string }[];
  expiring_by_month: { month: string; points_expiring: number; points_left_if_no_new_results: number; projected_rank_if_no_new_results: number | null }[];
};
type ProfileData = { player: string; data_as_of: string; singles: TourData; doubles: TourData };

function DefendingCard({ data }: { data: ProfileData }) {
  const [tour, setTour] = useState<'doubles' | 'singles'>(data.doubles.points >= data.singles.points ? 'doubles' : 'singles');
  const t = data[tour];
  return (
    <section className={styles.card} aria-label="Points you are defending">
      <div className={styles.seg} role="tablist">
        {(['doubles', 'singles'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tour === k} className={tour === k ? styles.segOn : ''} onClick={() => setTour(k)}>
            {k === 'doubles' ? 'Doubles' : 'Singles'} <span>{rankText(data[k].rank)}</span>
          </button>
        ))}
      </div>
      <p className={styles.headline}>
        <strong>{t.points} points</strong> · {t.counting_results} results count · as of {shortDate(data.data_as_of)}
      </p>

      <h4 className={styles.h}>If you add nothing</h4>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Month</th>
              <th className={styles.num}>Drops</th>
              <th className={styles.num}>Left</th>
              <th className={styles.num}>Ranking</th>
            </tr>
          </thead>
          <tbody>
            {t.expiring_by_month.map((m) => {
              const big = t.points > 0 && m.points_expiring / t.points >= 0.2;
              return (
                <tr key={m.month} className={big ? styles.big : ''}>
                  <td>
                    {monthLabel(m.month)}
                    {big ? <em className={styles.tag}>big drop</em> : null}
                  </td>
                  <td className={styles.num}>−{m.points_expiring}</td>
                  <td className={styles.num}>
                    {m.points_left_if_no_new_results}
                    <span className={styles.bar} style={{ width: `${Math.max(2, Math.round((m.points_left_if_no_new_results / Math.max(1, t.points)) * 40))}px` }} />
                  </td>
                  <td className={styles.num}>{rankText(m.projected_rank_if_no_new_results)}</td>
                </tr>
              );
            })}
            {t.expiring_by_month.length === 0 ? (
              <tr>
                <td colSpan={4}>Nothing drops in the next year.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <details className={styles.more}>
        <summary>Every result that counts ({t.points_book.length})</summary>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Drops</th>
                <th>Result</th>
                <th className={styles.num}>Pts</th>
              </tr>
            </thead>
            <tbody>
              {t.points_book.map((r) => (
                <tr key={`${r.result}-${r.drops}`}>
                  <td>{shortDate(r.drops)}</td>
                  <td>{r.result}</td>
                  <td className={styles.num}>{r.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className={styles.foot}>Your best 18 results count. Points drop 53 weeks after the tournament week. “Ranking” is a 2025-shaped estimate.</p>
    </section>
  );
}

// ------------------------------------------------------------------ what you would get into (entry_check)
type Side = {
  verdict: string;
  against_latest_cut: string;
  main_draw_record?: Record5 | null;
  main_or_qualifying_record?: Record5 | null;
  entry_record?: Record5 | null;
  your_rank?: number | null;
  team_ranking?: number | null;
  expected_points?: number | null;
};
/** In how many of the last seasons on record this ranking would have got in, with each season's real cut. */
type Record5 = { made: number; of: number; seasons: { year: number; cut: number; got_in: boolean }[] };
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
  best_pick_that_week?: boolean;
  cuts_by_season?: Record<string, Cuts>;
  page_url: string;
};
type Cuts = { singles_main?: number; singles_qualifying?: number; doubles?: number };
type EntryData = { window: string; sort?: string; filter?: string; events_total: number; events_before_filter?: number; events: EntryRow[]; projected_events?: number };

const VERDICT: Record<string, { label: string; tone: 'good' | 'mid' | 'bad' | 'none' }> = {
  'likely main draw': { label: 'Main', tone: 'good' },
  'likely at least qualifying': { label: 'Quali', tone: 'mid' },
  borderline: { label: 'Maybe', tone: 'mid' },
  unlikely: { label: 'Unlikely', tone: 'bad' },
  'likely in': { label: 'In', tone: 'good' },
  'no cut on record': { label: 'No data', tone: 'none' },
};

type Tone = 'good' | 'mid' | 'bad' | 'none';

/**
 * The plain fact for an event whose real cut for ITS OWN season is already known: did this ranking make it?
 * (Upcoming events have no such cut yet, so they show how many past seasons the ranking would have got in.)
 */
function fact(text: string, eventYear: string, cuts: Record<string, Cuts> | undefined, side: 'singles' | 'doubles'): { label: string; tone: Tone; cut: number | null } | null {
  const year = /\((\d{4})\)/.exec(text)?.[1];
  if (!year || year !== eventYear) return null;
  const c = cuts?.[year];
  if (side === 'doubles') return { label: text.startsWith('would have got in') ? 'Got in' : 'Missed', tone: text.startsWith('would have got in') ? 'good' : 'bad', cut: c?.doubles ?? null };
  if (text.startsWith('would have made main')) return { label: 'Made main', tone: 'good', cut: c?.singles_main ?? null };
  if (text.startsWith('would have made qual')) return { label: 'Made quali', tone: 'mid', cut: c?.singles_qualifying ?? null };
  return { label: 'Missed', tone: 'bad', cut: c?.singles_qualifying ?? c?.singles_main ?? null };
}

function Pill({ label, tone }: { label: string; tone: Tone }) {
  return <span className={`${styles.pill} ${styles[tone]}`}>{label}</span>;
}

/** "2 of 5": seasons the ranking would have got in, out of the seasons on record. */
const ofText = (r: Record5) => `${r.made} of ${r.of}`;
/** Green when the ranking got in at least 3 times in 4, amber from about a third, red below that. */
const recordTone = (r: Record5): Tone => (r.made / r.of >= 0.75 ? 'good' : r.made / r.of >= 0.35 ? 'mid' : 'bad');
const seasonsText = (r: Record5) => `last ${r.of} ${r.of === 1 ? 'season' : 'seasons'}`;

function SideCell({ side, kind, eventYear, cuts }: { side: Side | null; kind: 'singles' | 'doubles'; eventYear: string; cuts: Record<string, Cuts> | undefined }) {
  if (!side) return <>—</>;
  const f = fact(side.against_latest_cut, eventYear, cuts, kind);
  if (f) {
    return (
      <>
        <Pill label={f.label} tone={f.tone} />
        <small>{f.cut != null ? `real cut ${f.cut}` : 'real cut on record'}</small>
      </>
    );
  }
  const v = VERDICT[side.verdict] ?? { label: side.verdict, tone: 'none' as const };
  if (kind === 'doubles') {
    const r = side.entry_record;
    return (
      <>
        {r ? <Pill label={ofText(r)} tone={recordTone(r)} /> : <Pill label={v.label} tone={v.tone} />}
        {r && r.of < 3 ? <small>{seasonsText(r)} only</small> : null}
      </>
    );
  }
  // singles: the main draw and qualifying are separate chances, so each gets its own labelled pill
  const main = side.main_draw_record;
  const either = side.main_or_qualifying_record;
  const thin = Math.min(main?.of ?? 99, either?.of ?? 99);
  return (
    <>
      <div className={styles.line}>{main ? <Pill label={`Main ${ofText(main)}`} tone={recordTone(main)} /> : <Pill label="Main –" tone="none" />}</div>
      <div className={styles.line}>{either ? <Pill label={`Quali ${ofText(either)}`} tone={recordTone(either)} /> : <Pill label="Quali –" tone="none" />}</div>
      {thin < 3 ? <small>{seasonsText((main ?? either)!)} only</small> : null}
    </>
  );
}

const FILTER_LABEL: Record<string, string> = {
  singles_main_draw: 'Singles main draw only',
  singles_qualifying_or_better: 'Singles main draw or qualifying',
  doubles_in: 'Doubles entry only',
};

function EntriesCard({ data }: { data: EntryData }) {
  const [all, setAll] = useState(false);
  const rows = all ? data.events : data.events.slice(0, 12);
  const byDeadline = data.sort === 'deadline';
  const [from, to] = data.window.split(' to ');
  return (
    <section className={styles.card} aria-label="Events">
      <p className={styles.headline}>
        <strong>{data.events_total} events</strong> · {shortDate(from)} – {shortDate(to)}
        {data.filter ? <span className={styles.filterTag}>{FILTER_LABEL[data.filter] ?? data.filter}</span> : null}
        {byDeadline ? <span className={styles.filterTag}>Soonest deadline first</span> : null}
      </p>
      {data.events.length === 0 ? <p className={styles.foot}>Nothing matched. Try a wider window.</p> : null}
      {data.events.length > 0 ? (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Event</th>
                <th>Singles</th>
                <th>Doubles</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const dl = e.next_deadline;
                const year = e.week_of.slice(0, 4);
                return (
                  <tr key={`${e.week_of}-${e.name}`}>
                    <td className={styles.event}>
                      <a href={e.page_url} target="_blank" rel="noreferrer">
                        {e.name}
                      </a>
                      {e.best_pick_that_week ? <em className={styles.best}>Best pick</em> : null}
                      <small>
                        {shortDate(e.week_of)} · {e.level.replace('Challenger', 'CH')} · {e.surface}
                        {e.calendar !== 'published' ? <em className={styles.tag}>date from last year</em> : null}
                      </small>
                      {dl ? (
                        <small>
                          closes {shortDate(dl.date)} · <span className={dl.days_left <= 7 ? styles.urgent : ''}>{dl.days_left === 0 ? 'today' : `${dl.days_left} days`}</span>
                        </small>
                      ) : null}
                    </td>
                    <td>
                      <SideCell side={e.singles} kind="singles" eventYear={year} cuts={e.cuts_by_season} />
                    </td>
                    <td>
                      <SideCell side={e.doubles} kind="doubles" eventYear={year} cuts={e.cuts_by_season} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {data.events.length > 12 ? (
        <button className={styles.moreBtn} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${data.events.length}`}
        </button>
      ) : null}
      <p className={styles.foot}>
        Events already played show the real cut and whether your current ranking made it. For the rest, “3 of 5” means your ranking would have got in during 3 of the last 5 seasons, going by that event’s real cuts. Quali means at least qualifying, so it is never lower than Main.
        {data.projected_events ? ` ${data.projected_events} events use last season's dates.` : ''}
      </p>
    </section>
  );
}

// ------------------------------------------------------------------ a season plan (plan_year)
type PlanData = {
  summary: {
    events_planned: number;
    weeks_off: number;
    total_travel_km: number;
    year_end_outlook: Record<'singles' | 'doubles', { now: { rank: number; points: number }; rank: { best_case: number | null; median: number | null; worst_case: number | null } }>;
  };
  schedule: { week_of: string; name: string; country: string | null; level: string; page_url: string; singles: { main_draw_record: Record5 | null; main_or_qualifying_record: Record5 | null }; doubles: { entry_record: Record5 | null }; calendar: string }[];
  cautions: string[];
};

function PlanCard({ data }: { data: PlanData }) {
  const [all, setAll] = useState(false);
  const s = data.summary;
  const rows = all ? data.schedule : data.schedule.slice(0, 8);
  return (
    <section className={styles.card} aria-label="Season plan">
      <p className={styles.headline}>
        <strong>{s.events_planned} events</strong> · {s.weeks_off} weeks off · about {Math.round(s.total_travel_km / 100) * 100} km
      </p>
      <h4 className={styles.h}>Where your ranking could end the year</h4>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th />
              <th className={styles.num}>Now</th>
              <th className={styles.num}>Good year</th>
              <th className={styles.num}>Middle</th>
              <th className={styles.num}>Bad year</th>
            </tr>
          </thead>
          <tbody>
            {(['doubles', 'singles'] as const).map((k) => (
              <tr key={k}>
                <td>{k === 'doubles' ? 'Doubles' : 'Singles'}</td>
                <td className={styles.num}>{rankText(s.year_end_outlook[k].now.rank)}</td>
                <td className={styles.num}>{rankText(s.year_end_outlook[k].rank.best_case)}</td>
                <td className={styles.num}>{rankText(s.year_end_outlook[k].rank.median)}</td>
                <td className={styles.num}>{rankText(s.year_end_outlook[k].rank.worst_case)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4 className={styles.h}>Schedule</h4>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Week</th>
              <th>Event</th>
              <th className={styles.num}>Singles</th>
              <th className={styles.num}>Doubles</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={`${e.week_of}-${e.name}`}>
                <td className={styles.nowrap}>{shortDate(e.week_of)}</td>
                <td className={styles.event}>
                  <a href={e.page_url} target="_blank" rel="noreferrer">
                    {e.name}
                  </a>
                  <small>
                    {e.country} · {e.level.replace('Challenger', 'CH')}
                    {e.calendar !== 'published' ? <em className={styles.tag}>date from last year</em> : null}
                  </small>
                </td>
                <td className={styles.num}>{e.singles.main_or_qualifying_record ? ofText(e.singles.main_or_qualifying_record) : '—'}</td>
                <td className={styles.num}>{e.doubles.entry_record ? ofText(e.doubles.entry_record) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.schedule.length > 8 ? (
        <button className={styles.moreBtn} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${data.schedule.length}`}
        </button>
      ) : null}
      {data.cautions.length > 0 ? (
        <ul className={styles.cautions}>
          {data.cautions.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      ) : null}
      <p className={styles.foot}>Ranges come from simulating the planned events. “3 of 5” is how many of the last 5 seasons your ranking would have got into the main draw or qualifying (singles) or the doubles draw, going by that event’s real cuts.</p>
    </section>
  );
}

// ------------------------------------------------------------------ picker
export function AskCard({ tool, data }: { tool: string; data: unknown }) {
  if (tool === 'my_profile') return <DefendingCard data={data as ProfileData} />;
  if (tool === 'entry_check') return <EntriesCard data={data as EntryData} />;
  if (tool === 'plan_year') return <PlanCard data={data as PlanData} />;
  return null;
}
