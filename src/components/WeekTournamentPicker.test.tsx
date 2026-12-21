import { describe, it, expect, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import WeekTournamentPicker from './WeekTournamentPicker';
import type { ScheduleRow } from '@/lib/types';

// The picker now persists the active filter to sessionStorage so Back-
// navigation restores it. Clear it between tests so a filter toggled in one
// case doesn't restore as the baseline in the next.
beforeEach(() => {
  try { window.sessionStorage.clear(); } catch { /* jsdom may lack it */ }
});

function row(partial: Partial<ScheduleRow> & Pick<ScheduleRow, 'slug' | 'name' | 'week' | 'level' | 'surface' | 'start_date'>): ScheduleRow {
  return {
    edition_id: partial.slug,
    tournament_id: partial.slug,
    city: partial.name,
    country: null,
    year: 2026,
    end_date: partial.start_date,
    indoor: null,
    source: 'test',
    status: 'held',
    ...partial,
  } as ScheduleRow;
}

// Spread across 3 weeks, mixing surfaces (Clay/Hard) and levels (ATP/Challenger).
const tournaments: ScheduleRow[] = [
  row({ slug: 'buenos-aires', name: 'Buenos Aires Challenger', week: 2, start_date: '2026-01-05', end_date: '2026-01-11', level: 'Challenger 50', surface: 'Clay' }),
  row({ slug: 'cordoba',      name: 'Cordoba Open',            week: 3, start_date: '2026-01-12', end_date: '2026-01-18', level: 'ATP 250',        surface: 'Clay' }),
  row({ slug: 'canberra',     name: 'Canberra',                week: 3, start_date: '2026-01-12', end_date: '2026-01-18', level: 'Challenger 125', surface: 'Hard' }),
  row({ slug: 'indian-wells', name: 'BNP Paribas Open',        week: 9, start_date: '2026-03-02', end_date: '2026-03-08', level: 'ATP 1000',       surface: 'Hard' }),
  row({ slug: 'brasilia',     name: 'Brasilia',                week: 9, start_date: '2026-03-02', end_date: '2026-03-08', level: 'Challenger',     surface: 'Clay' }),
  row({ slug: 'thionville',   name: 'Thionville',              week: 9, start_date: '2026-03-02', end_date: '2026-03-08', level: 'Challenger',     surface: 'Hard' }),
];

const isVisible = (el: Element) => (el as HTMLElement).style.display !== 'none';
const weekRows = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('[data-week-row]'));
const visibleWeekRows = (root: HTMLElement) => weekRows(root).filter(isVisible);
const details = (root: HTMLElement, key: string) =>
  root.querySelector<HTMLDetailsElement>(`details[data-week-key="${key}"]`)!;
const weekCountText = (root: HTMLElement, key: string) =>
  details(root, key).querySelector('[data-week-count]')!.textContent!.trim();

describe('WeekTournamentPicker pill filtering', () => {
  it('shows all week groups and no hidden rows by default', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);
    expect(screen.getByText('Week 2')).toBeTruthy();
    expect(screen.getByText('Week 3')).toBeTruthy();
    expect(screen.getByText('Week 9')).toBeTruthy();
    // every week row is visible (no inline display:none)
    expect(visibleWeekRows(container).length).toBe(weekRows(container).length);
  });

  it('lights ATP and Challenger by default and leaves ITF off', () => {
    render(<WeekTournamentPicker tournaments={[
      ...tournaments,
      row({ slug: 'itf-m15-x', name: 'M15 X', week: 3, start_date: '2026-01-12', level: 'ITF M15', surface: 'Hard' }),
    ]} />);
    const lit = (name: string) => screen.getByRole('button', { name }).className.includes('chip--on');
    expect(lit('ATP')).toBe(true);
    expect(lit('Challenger')).toBe(true);
    expect(lit('ITF')).toBe(false);
  });

  it('keeps the week groups and filters rows when a level pill is switched off', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);
    // ATP starts lit; switching it off leaves Challenger only.
    fireEvent.click(screen.getByRole('button', { name: 'ATP' }));

    const visible = visibleWeekRows(container);
    // Buenos Aires, Canberra, Brasilia, Thionville
    expect(visible.length).toBe(4);
    expect(visible.every(r => r.getAttribute('data-level-cat') === 'Challenger')).toBe(true);

    // per-week counts reflect the filtered totals
    expect(weekCountText(container, '2')).toBe('1 tournament');
    expect(weekCountText(container, '3')).toBe('1 tournament');
    expect(weekCountText(container, '9')).toBe('2 tournaments');

    // the week-grouped view stays mounted; the flat results list does not take over
    expect(details(container, '9')).toBeTruthy();
  });

  it('filters by surface and combines pills with AND', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);

    fireEvent.click(screen.getByRole('button', { name: 'Clay' }));
    let visible = visibleWeekRows(container);
    expect(visible.length).toBe(3); // Buenos Aires, Cordoba, Brasilia
    expect(visible.every(r => r.getAttribute('data-surface') === 'Clay')).toBe(true);

    // switch ATP off → Clay AND Challenger
    fireEvent.click(screen.getByRole('button', { name: 'ATP' }));
    visible = visibleWeekRows(container);
    expect(visible.length).toBe(2); // Buenos Aires, Brasilia
    expect(visible.every(r =>
      r.getAttribute('data-surface') === 'Clay' && r.getAttribute('data-level-cat') === 'Challenger',
    )).toBe(true);
  });

  it('hides weeks with no matching tournaments', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);
    // Clay + Challenger leaves Week 3 (Cordoba=ATP, Canberra=Hard) empty
    fireEvent.click(screen.getByRole('button', { name: 'Clay' }));
    fireEvent.click(screen.getByRole('button', { name: 'ATP' }));
    expect(isVisible(details(container, '3'))).toBe(false);
    expect(isVisible(details(container, '2'))).toBe(true);
    expect(isVisible(details(container, '9'))).toBe(true);
  });

  it('restores all rows, weeks and counts when the pill is toggled off', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);
    const atp = screen.getByRole('button', { name: 'ATP' });

    fireEvent.click(atp); // off → Challenger only
    expect(visibleWeekRows(container).length).toBe(4);

    fireEvent.click(atp); // back on
    expect(visibleWeekRows(container).length).toBe(weekRows(container).length);
    expect(isVisible(details(container, '3'))).toBe(true);
    expect(weekCountText(container, '9')).toBe('3 tournaments');
  });

  it('hides ITF rows by default and reveals them only via the ITF pill', () => {
    const withItf = [
      ...tournaments,
      row({ slug: 'itf-m15-monastir-2026-01-12', name: 'M15 Monastir', week: 3, start_date: '2026-01-12', end_date: '2026-01-18', level: 'ITF M15', surface: 'Hard' }),
      row({ slug: 'itf-m25-canberra-2026-01-12', name: 'M25 Canberra', week: 3, start_date: '2026-01-12', end_date: '2026-01-18', level: 'ITF M25', surface: 'Hard' }),
    ];
    const { container } = render(<WeekTournamentPicker tournaments={withItf} />);

    // Default view: ITF rows hidden, week count excludes them.
    const itfRows = weekRows(container).filter(r => r.getAttribute('data-level-cat') === 'ITF');
    expect(itfRows.length).toBe(2);
    expect(itfRows.every(r => !isVisible(r))).toBe(true);
    expect(weekCountText(container, '3')).toBe('2 tournaments'); // Cordoba + Canberra only

    // ITF pill on → it ADDS to the lit ATP + Challenger instead of replacing them.
    fireEvent.click(screen.getByRole('button', { name: 'ITF' }));
    const cats = new Set(visibleWeekRows(container).map(r => r.getAttribute('data-level-cat')));
    expect(cats).toEqual(new Set(['ATP', 'Challenger', 'ITF']));
    expect(weekCountText(container, '3')).toBe('4 tournaments');

    // ATP and Challenger off → ITF only.
    fireEvent.click(screen.getByRole('button', { name: 'ATP' }));
    fireEvent.click(screen.getByRole('button', { name: 'Challenger' }));
    const visible = visibleWeekRows(container);
    expect(visible.length).toBe(2);
    expect(visible.every(r => r.getAttribute('data-level-cat') === 'ITF')).toBe(true);

    // Every level off → back to the ITF-hidden baseline.
    fireEvent.click(screen.getByRole('button', { name: 'ITF' }));
    expect(weekRows(container).filter(r => r.getAttribute('data-level-cat') === 'ITF').every(r => !isVisible(r))).toBe(true);
    expect(weekCountText(container, '3')).toBe('2 tournaments');
  });

  it('finds ITF events via text search even without the ITF pill', () => {
    // The browse view hides ITF behind its pill, but a typed query is explicit
    // intent — newly imported ITF events must be findable or they look missing.
    const withItf = [
      ...tournaments,
      row({ slug: 'itf-m15-monastir-2026-01-12', name: 'M15 Monastir', week: 3, start_date: '2026-01-12', end_date: '2026-01-18', level: 'ITF M15', surface: 'Hard' }),
    ];
    const { container } = render(<WeekTournamentPicker tournaments={withItf} />);
    const input = screen.getByRole('textbox', { name: 'Search tournaments' });

    fireEvent.input(input, { target: { value: 'monastir' } });
    const flatItf = container.querySelector<HTMLElement>('[data-search*="monastir"]')!;
    expect(isVisible(flatItf)).toBe(true);

    // Once a level tile is changed on purpose, it narrows search results too.
    fireEvent.click(screen.getByRole('button', { name: 'Challenger' }));
    fireEvent.input(input, { target: { value: 'monastir' } });
    expect(isVisible(flatItf)).toBe(false);

    // Clearing the search restores the ITF-hidden week-group baseline.
    fireEvent.click(screen.getByRole('button', { name: 'Challenger' }));
    fireEvent.input(input, { target: { value: '' } });
    const weekItf = weekRows(container).filter(r => r.getAttribute('data-level-cat') === 'ITF');
    expect(weekItf.every(r => !isVisible(r))).toBe(true);
  });

  it('does not auto-expand weeks when filtering', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);
    const openBefore = Array.from(
      container.querySelectorAll<HTMLDetailsElement>('details[data-week-key]'),
    ).filter(d => d.open).length;

    fireEvent.click(screen.getByRole('button', { name: 'Challenger' }));

    const openAfter = Array.from(
      container.querySelectorAll<HTMLDetailsElement>('details[data-week-key]'),
    ).filter(d => d.open && isVisible(d)).length;

    // filtering must not open additional week dropdowns
    expect(openAfter).toBeLessThanOrEqual(openBefore);
  });
});

describe('WeekTournamentPicker layout', () => {
  it('puts the date first in each week header and the week number second', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);
    const d = details(container, '2');
    expect(d.querySelector('.week-card__title')!.textContent).toContain('Jan 5');
    expect(d.querySelector('.week-card__title')!.textContent).not.toContain('Week');
    expect(d.querySelector('.week-card__sub')!.textContent).toMatch(/^Week 2 · 1 tournament$/);
  });

  it('shows every week open, and Collapse all closes them', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);
    const all = () => Array.from(container.querySelectorAll<HTMLDetailsElement>('details[data-week-key]'));
    expect(all().every(d => d.open)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all weeks' }));
    expect(all().every(d => !d.open)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all weeks' }));
    expect(all().every(d => d.open)).toBe(true);
  });

  it('keeps rows short: level and surface on the right, an arrow, no repeated date', () => {
    const { container } = render(<WeekTournamentPicker tournaments={tournaments} />);
    const rowEl = weekRows(container).find(r => r.textContent!.includes('Canberra'))!;
    expect(rowEl.querySelector('.t-lvl--ch')!.textContent).toBe('CH 125');
    expect(rowEl.querySelector('.t-surf')!.textContent).toBe('Hard');
    expect(rowEl.querySelector('.surface-dot--hard')).toBeTruthy();
    expect(rowEl.querySelector('.t-row__go')).toBeTruthy();
    expect(rowEl.querySelector('.t-row__sub')!.textContent).not.toMatch(/Jan/);
    const atp = weekRows(container).find(r => r.textContent!.includes('Cordoba'))!;
    expect(atp.querySelector('.t-lvl--atp')!.textContent).toBe('ATP 250');
    expect(atp.querySelector('.surface-dot--clay')).toBeTruthy();
  });
});

describe('WeekTournamentPicker opens the current week', () => {
  // Dates reach the client as full ISO timestamps (a pg date through JSON);
  // the current-week lookup used to turn those into Invalid Date and open nothing.
  it('tags the week containing today when dates are full timestamps', () => {
    const iso = (d: Date) => d.toISOString();
    const thisMonday = new Date();
    thisMonday.setUTCHours(0, 0, 0, 0);
    thisMonday.setUTCDate(thisMonday.getUTCDate() - ((thisMonday.getUTCDay() + 6) % 7));
    const weeksFromNow = (n: number) => new Date(thisMonday.getTime() + n * 7 * 86_400_000);
    const rows = [
      row({ slug: 'past', name: 'Past Event', week: 10, start_date: iso(weeksFromNow(-3)), level: 'Challenger 50', surface: 'Hard' }),
      row({ slug: 'now', name: 'Current Event', week: 11, start_date: iso(weeksFromNow(0)), level: 'Challenger 50', surface: 'Hard' }),
      row({ slug: 'next', name: 'Next Event', week: 12, start_date: iso(weeksFromNow(1)), level: 'Challenger 50', surface: 'Hard' }),
    ];
    const { container } = render(<WeekTournamentPicker tournaments={rows} />);
    expect(details(container, '11').open).toBe(true);
    const tag = screen.getByText('Current');
    expect(details(container, '11').contains(tag)).toBe(true);
    expect(details(container, '10').querySelector('.tag-soft--brand')).toBeNull();
  });
});

describe('WeekTournamentPicker with Date-object start dates', () => {
  // Older seasons hand the picker real Date objects; String#slice on those
  // crashed the whole page ("e.slice is not a function").
  it('renders and opens the current week when start_date is a Date', () => {
    const thisMonday = new Date();
    thisMonday.setUTCHours(0, 0, 0, 0);
    thisMonday.setUTCDate(thisMonday.getUTCDate() - ((thisMonday.getUTCDay() + 6) % 7));
    const rows = [
      row({ slug: 'now', name: 'Current Event', week: 11, start_date: thisMonday as unknown as string, end_date: thisMonday as unknown as string, level: 'Challenger 50', surface: 'Hard' }),
      row({ slug: 'old', name: 'Old Event', week: 2, start_date: new Date('2024-01-08T00:00:00Z') as unknown as string, end_date: new Date('2024-01-14T00:00:00Z') as unknown as string, level: 'ATP 250', surface: 'Hard' }),
    ];
    const { container } = render(<WeekTournamentPicker tournaments={rows} />);
    expect(details(container, '11').open).toBe(true);
  });
});
