import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getEditionsWithCutoffsByIds, getTournamentDetailRowsBySlug, getItfPriorYearCutEditions } from '@/lib/db';
import type { TournamentDetailRow } from '@/lib/db';
import { CutoffSnapshot, ScheduleRow } from '@/lib/types';
import { CURRENT_SEASON, EARLIEST_SEASON } from '@/lib/seasons';
import { googleFlightsUrl, travelDate } from '@/lib/tournament-links';
import { backLinkFor } from '@/lib/back-link';
import ScheduleShareButton from '@/components/ScheduleShareButton';
import SaveButton from '@/components/SaveButton';
import StopConditions from '@/components/StopConditions';
import UnitsSwitch from '@/components/UnitsSwitch';
import type { EditionConditions } from '@/lib/conditions';
import { loadConditionsForEditions } from '@/lib/edition-conditions';
import { parseEditionIds } from '@/lib/auth-core';
import { scheduleShareText, toShareStops } from '@/lib/schedule-share';
import { shareMetadata } from '@/lib/share-meta';
import { levelInkClass } from '@/lib/level-ink';

export const dynamic = 'force-dynamic';

// A shared /schedule link previews as the swing itself — route, dates, stops —
// with an image of it, rather than the homepage's generic card.
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ build?: string; year?: string }>;
}): Promise<Metadata> {
  const { build, year } = await searchParams;
  const ids = parseEditionIds(build ?? '');
  const base: Metadata = { title: 'Your schedule', robots: { index: false } };
  if (ids.length === 0) return base;
  try {
    const stops = toShareStops((await getEditionsWithCutoffsByIds(ids)).map((r) => r.edition));
    const { title, description } = scheduleShareText(stops);
    const buildParam = encodeURIComponent(ids.join(','));
    const path = `/schedule?build=${buildParam}${year ? `&year=${encodeURIComponent(year)}` : ''}`;
    return {
      ...base,
      description,
      ...shareMetadata({
        title,
        description,
        path,
        image: `/api/og/schedule?build=${buildParam}`,
        imageAlt: title,
      }),
    };
  } catch {
    return base;
  }
}

// --- cut extraction (compact, mirrors the tournament page's logic) ----------
function findCut(cutoffs: CutoffSnapshot[], event: 'singles' | 'doubles', draw: 'main' | 'qualifying') {
  return cutoffs.find((c) => c.event_type === event && c.draw_type === draw) ?? null;
}
function singlesNum(c: CutoffSnapshot | null): number | null {
  if (!c) return null;
  return c.last_alternate_rank ?? c.last_direct_acceptance_rank ?? null;
}
function doublesNum(c: CutoffSnapshot | null, isChallenger: boolean): number | null {
  if (!c) return null;
  if (isChallenger) return c.challenger_doubles_advanced_cut_rank ?? c.last_alternate_rank ?? c.last_direct_acceptance_rank ?? null;
  return c.last_alternate_rank ?? c.last_direct_acceptance_rank ?? null;
}
// A draw whose sheet reported byes was not full, so nobody was cut and any ranking got in. That holds
// even when the sheet's box still names the lowest player in (San Salvador qualifying: 3 byes, "2160").
// A Challenger doubles advance cut is a real cut regardless: only its on-site draw had open places.
function isOpenDraw(c: CutoffSnapshot | null): boolean {
  return c != null && (c.byes_count ?? 0) > 0 && c.challenger_doubles_advanced_cut_rank == null;
}
function hasAnyCut(cutoffs: CutoffSnapshot[]): boolean {
  // An open draw is real data for this edition too, so it must not fall back to last year's numbers.
  return cutoffs.some(
    (c) =>
      c.last_direct_acceptance_rank != null ||
      c.last_alternate_rank != null ||
      c.challenger_doubles_advanced_cut_rank != null ||
      isOpenDraw(c)
  );
}
function isItf(level: string) {
  return level.toLowerCase().startsWith('itf');
}
function isChallenger(level: string) {
  return level.toLowerCase().includes('challenger');
}
function displayName(name: string) {
  return name.replace(/,\s*[A-Z]{2}$/, '');
}
function fmtRange(start: string | null, end: string | null): string {
  const f = (d: string) =>
    new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(d));
  if (!start) return 'TBD';
  return end ? `${f(start)} – ${f(end)}` : f(start);
}
// Weekday included — the flight connector is specifically calling out the
// travel day (usually a Friday), so the day name is the point, not just the date.
function fmtDay(d: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${d}T00:00:00Z`)
  );
}

type Stop = {
  edition: ScheduleRow;
  // The edition whose cuts we actually show (this year's if imported, else the
  // most recent prior year with data — labelled so it's clear it's a reference).
  refCutoffs: CutoffSnapshot[];
  refYear: number | null;
};

// Pick the cut data to display for a stop: this edition's own cuts if present,
// otherwise the most recent prior edition of the same tournament that has cuts
// (ATP/Challenger by slug; ITF by tier + city + week).
async function resolveStop(row: TournamentDetailRow): Promise<Stop> {
  const edition = row.edition;

  if (hasAnyCut(row.cutoffs)) {
    return { edition, refCutoffs: row.cutoffs, refYear: edition.year };
  }

  if (isItf(edition.level)) {
    const itf = await getItfPriorYearCutEditions(edition.level, edition.city, edition.week, edition.year);
    if (itf.length && hasAnyCut(itf[0].cutoffs)) {
      return { edition, refCutoffs: itf[0].cutoffs, refYear: itf[0].edition.year };
    }
    return { edition, refCutoffs: [], refYear: null };
  }

  const history = await getTournamentDetailRowsBySlug(
    edition.slug,
    CURRENT_SEASON - EARLIEST_SEASON + 1,
    edition.year - 1
  );
  const ref = history.find((h) => hasAnyCut(h.cutoffs));
  return ref
    ? { edition, refCutoffs: ref.cutoffs, refYear: ref.edition.year }
    : { edition, refCutoffs: [], refYear: null };
}

function CutChip({ label, value, open = false }: { label: string; value: number | null; open?: boolean }) {
  return (
    <div className="sched-cut">
      <div className="sched-cut__label">{label}</div>
      {open ? (
        <div className="sched-cut__val" title="The draw wasn't full, so any ranking got in">
          Any rank
        </div>
      ) : (
        <div className={`sched-cut__val${value == null ? ' sched-cut__val--na' : ''}`}>
          {value == null ? '—' : `#${value}`}
        </div>
      )}
    </div>
  );
}

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ build?: string; year?: string; from?: string }>;
}) {
  const { build, year, from } = await searchParams;
  const ids = (build ?? '').split(',').map((s) => s.trim()).filter(Boolean);

  // Bare /schedule (no picks) keeps its old behaviour: send people to the calendar.
  if (ids.length === 0) redirect('/cuts');

  const rows = await getEditionsWithCutoffsByIds(ids);
  if (rows.length === 0) redirect('/cuts');

  // getEditionsWithCutoffsByIds returns rows in the order the ?build= URL
  // lists their edition IDs — the order tournaments were added in the
  // Builder, not the order they're actually played. A schedule numbered 1, 2,
  // 3 with a flight between each pair only makes sense chronologically, and
  // the flight date/direction below depends on "prev" genuinely being the
  // stop played right before this one — added out of order, "prev" could be a
  // tournament weeks away, and the Friday shown had nothing to do with either
  // leg of the actual trip.
  const stops = (await Promise.all(rows.map(resolveStop))).sort((a, b) => {
    const ad = a.edition.start_date;
    const bd = b.edition.start_date;
    if (!ad && !bd) return 0;
    if (!ad) return 1; // undated stops sort last rather than scrambling the itinerary
    if (!bd) return -1;
    return ad < bd ? -1 : ad > bd ? 1 : 0;
  });

  // Weather, elevation and ball per stop; a failed lookup leaves them off
  // rather than taking the itinerary down.
  const conditions = await loadConditionsForEditions(stops.map((s) => s.edition.edition_id)).catch(
    (): Record<string, EditionConditions> => ({})
  );
  const hasConditions = Object.keys(conditions).length > 0;

  const builderHref = `/?build=${encodeURIComponent(ids.join(','))}${year ? `&year=${encodeURIComponent(year)}` : ''}`;
  // Back goes where you came from (?from=, e.g. Saved); otherwise the Builder.
  const safeFrom = from && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/\\') ? from : null;
  const back = safeFrom ? backLinkFor(safeFrom, CURRENT_SEASON) : { href: builderHref, label: '← Back to builder' };
  // Tournament pages opened from here come back to this itinerary.
  const selfHref = `/schedule?build=${encodeURIComponent(ids.join(','))}${year ? `&year=${encodeURIComponent(year)}` : ''}${safeFrom ? `&from=${encodeURIComponent(safeFrom)}` : ''}`;
  const surfaces = Array.from(new Set(stops.map((s) => s.edition.surface))).filter(Boolean);
  const first = stops[0].edition;
  const last = stops[stops.length - 1].edition;
  const dateRange = fmtRange(first.start_date, last.end_date ?? last.start_date);

  return (
    <main className="page page--slim">
      <a href={back.href} className="back-link">{back.label}</a>

      <div className="sched-head" style={{ margin: '8px 0 8px' }}>
        <div>
          <h1 className="page-title" style={{ marginBottom: 6 }}>Your schedule</h1>
        </div>
        <div className="sched-actions">
          <SaveButton
            editionIds={stops.map((s) => s.edition.edition_id)}
            label="Save schedule"
            savedLabel="Saved to My schedule"
          />
          <ScheduleShareButton />
        </div>
      </div>
      <div className="sched-lede">
        <p className="page-lede" style={{ marginBottom: 0 }}>
          {stops.length} stop{stops.length === 1 ? '' : 's'}
          {surfaces.length ? ` · ${surfaces.join(' / ')}` : ''}
          {dateRange ? ` · ${dateRange}` : ''}. Cuts are the most recent on record.
        </p>
        {hasConditions && <UnitsSwitch />}
      </div>

      <div className="sched-list">
        {stops.map((stop, i) => {
          const e = stop.edition;
          const prev = i > 0 ? stops[i - 1].edition : null;
          const ch = isChallenger(e.level);
          const smCut = findCut(stop.refCutoffs, 'singles', 'main');
          const sqCut = findCut(stop.refCutoffs, 'singles', 'qualifying');
          const ddCut = findCut(stop.refCutoffs, 'doubles', 'main');
          const sm = singlesNum(smCut);
          const sq = singlesNum(sqCut);
          const dd = doublesNum(ddCut, ch);
          // ATP 500s also hold doubles qualifying.
          const five = e.level === 'ATP 500';
          const dqCut = five ? findCut(stop.refCutoffs, 'doubles', 'qualifying') : null;
          // The Friday between this stop and the one before it — always the
          // Friday immediately ahead of THIS stop's start, so a gap of any
          // length still lands on the travel day that actually gets you here
          // on time, not some arbitrary midpoint (today, if that Friday just passed).
          const flightDate = prev ? travelDate(e.start_date) : null;
          const flights = prev ? googleFlightsUrl(prev.city, e.city, flightDate, prev, e) : null;
          return (
            <div key={e.edition_id} className="sched-stop">
              {prev && flights && (
                <div className="sched-connector">
                  <span className="sched-connector__rule" aria-hidden="true" />
                  <a
                    href={flights}
                    target="_blank"
                    rel="noreferrer"
                    className="sched-connector__link"
                    title={`Flights ${prev.city} → ${e.city}`}
                  >
                    <span aria-hidden="true">✈︎</span>
                    {prev.city} → {e.city}
                    {flightDate && <span className="sched-connector__date">{fmtDay(flightDate)}</span>}
                  </a>
                  <span className="sched-connector__rule" aria-hidden="true" />
                </div>
              )}
              <div className="sched-card">
                <div className="sched-card__top">
                  <div className="sched-card__title">
                    <span className="sched-card__num">{i + 1}</span>
                    <a href={`/tournaments/${e.slug}?year=${e.year}&from=${encodeURIComponent(selfHref)}`} className="sched-card__name">
                      {displayName(e.name)}
                    </a>
                  </div>
                  <div className="sched-card__dates">
                    {fmtRange(e.start_date, e.end_date)}
                    <div>Week {e.week ?? '—'}</div>
                  </div>
                </div>
                <p className="sched-card__meta">
                  {e.city}{e.country ? `, ${e.country}` : ''} · <span className={levelInkClass(e.level)}>{e.level}</span> · {e.surface}
                </p>

                <div className={five ? 'sched-cuts sched-cuts--four' : 'sched-cuts'}>
                  <CutChip label="Singles MD" value={sm} open={isOpenDraw(smCut)} />
                  <CutChip label="Singles Q" value={sq} open={isOpenDraw(sqCut)} />
                  <CutChip label="Doubles" value={dd} open={isOpenDraw(ddCut)} />
                  {five && <CutChip label="Doubles Q" value={doublesNum(dqCut, false)} open={isOpenDraw(dqCut)} />}
                </div>
                <StopConditions conditions={conditions[e.edition_id]} />

                <div className="sched-actions">
                  {stop.refYear != null && stop.refYear !== e.year && (
                    <span className="sched-ref">cuts from {stop.refYear}</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 16, lineHeight: 1.5 }}>
        MD = singles main draw · Q = singles qualifying · Doubles = advance entry · Doubles Q = doubles qualifying (ATP 500s). Cut numbers are
        the last direct acceptance (or post-withdrawal cut where known) from the most recent
        edition on record.
      </p>
    </main>
  );
}
