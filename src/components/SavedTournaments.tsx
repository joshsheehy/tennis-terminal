'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import AddTournamentPicker from '@/components/AddTournamentPicker';
import { accountApi } from '@/lib/account-client';
import type { Phase, SavedItem, Tab } from '@/lib/saved-schedule';
import { levelInkClass } from '@/lib/level-ink';

// The Saved page's list: Upcoming / Past tabs (the tournament on now leads
// Upcoming), one compact row per tournament, and an Edit mode that reveals the
// remove buttons.

const TABS: { key: Tab; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
];

const EMPTY: Record<Tab, string> = {
  upcoming: 'No upcoming tournaments saved.',
  past: 'No past tournaments yet.',
};

type Row = SavedItem & { label: string; phase: Phase };

function displayName(name: string) {
  return name.replace(/,\s*[A-Z]{2}$/, '');
}

function badge(start: string | null): { month: string; day: string } {
  if (!start) return { month: 'TBD', day: '–' };
  const d = new Date(`${start}T00:00:00Z`);
  return {
    month: d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
    day: String(d.getUTCDate()),
  };
}

// The tournament's spend, or the way to start logging it. Two currencies fit;
// any more are folded into "+N".
function ExpenseChip({ editionId, name, totals, tab }: { editionId: string; name: string; totals?: string[]; tab: Tab }) {
  return (
    <a
      href={`/expenses/${editionId}?tab=${tab}`}
      className={`saved-row__spend${totals ? '' : ' saved-row__spend--empty'}`}
      aria-label={totals ? `Expenses for ${name}: ${totals.join(', ')}` : `Add expenses for ${name}`}
    >
      {totals ? (
        <>
          {totals.slice(0, 2).map((t) => (
            <span key={t}>{t}</span>
          ))}
          {totals.length > 2 && <span>+{totals.length - 2}</span>}
        </>
      ) : (
        '+ $'
      )}
    </a>
  );
}

export default function SavedTournaments({
  groups,
  initialTab,
  spentOn = {},
}: {
  groups: Record<Tab, Row[]>;
  initialTab: Tab;
  /** Formatted expense totals per edition id (one per currency), where anything was logged. */
  spentOn?: Record<string, string[]>;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const rows = groups[tab];
  const upcomingIds = groups.upcoming.map((r) => r.editionId).join(',');
  const anySaved = TABS.some((t) => groups[t.key].length > 0);
  const savedIds = TABS.flatMap((t) => groups[t.key].map((r) => r.editionId));

  async function remove(id: string) {
    setRemoving(id);
    const result = await accountApi('/api/saved', 'DELETE', { editionIds: [id] });
    setRemoving(null);
    if (result.ok) router.refresh();
  }

  return (
    <div className={`saved${editing ? ' saved--editing' : ''}`}>
      <div className="saved__bar">
        <div className="saved-tabs" role="tablist" aria-label="Saved tournaments">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={`saved-tabs__tab${tab === t.key ? ' saved-tabs__tab--on' : ''}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
              <span className="saved-tabs__count">{groups[t.key].length}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="link-button saved__edit"
          onClick={() => {
            setEditing((e) => !e);
            setPicking(false);
          }}
        >
          {editing ? 'Done' : 'Edit'}
        </button>
      </div>

      {(editing || !anySaved) &&
        (picking ? (
          <AddTournamentPicker savedIds={savedIds} onClose={() => setPicking(false)} />
        ) : (
          <button type="button" className="saved__add" onClick={() => setPicking(true)}>
            <span aria-hidden="true">+</span> Add tournament
          </button>
        ))}

      {rows.length === 0 ? (
        <p className="saved__empty">
          {anySaved
            ? EMPTY[tab]
            : 'Nothing saved yet. Add a tournament above, tap Save on any tournament page, or build a run in the Builder and tap Save to schedule.'}
        </p>
      ) : (
        <ul className="saved-list">
          {rows.map((r) => {
            const b = badge(r.start);
            return (
              <li key={r.editionId} className={`saved-row saved-row--${r.phase}`}>
                <Link href={`/tournaments/${r.slug}?year=${r.year}&from=${encodeURIComponent(`/account?tab=${tab}`)}`} className="saved-row__link">
                  <span className="saved-row__date" aria-hidden="true">
                    <span className="saved-row__month">{b.month}</span>
                    <span className="saved-row__day">{b.day}</span>
                  </span>
                  <span className="saved-row__body">
                    <span className="saved-row__name">{displayName(r.name)}</span>
                    <span className="saved-row__meta">
                      {r.city}
                      {r.country ? `, ${r.country}` : ''} · <span className={levelInkClass(r.level)}>{r.level}</span>
                    </span>
                  </span>
                </Link>
                {!editing && (
                  <span className="saved-row__side">
                    <span className="saved-row__when">{r.label}</span>
                    <ExpenseChip editionId={r.editionId} name={displayName(r.name)} totals={spentOn[r.editionId]} tab={tab} />
                  </span>
                )}
                {editing && (
                  <button
                    type="button"
                    className="saved-row__remove"
                    onClick={() => remove(r.editionId)}
                    disabled={removing === r.editionId}
                    aria-label={`Remove ${displayName(r.name)}`}
                  >
                    {removing === r.editionId ? '…' : 'Remove'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {tab === 'upcoming' && groups.upcoming.length > 0 && (
        <div className="saved__actions">
          <a href={`/schedule?build=${encodeURIComponent(upcomingIds)}&from=%2Faccount`} className="sched-btn">
            View itinerary
          </a>
          <a href={`/?build=${encodeURIComponent(upcomingIds)}`} className="sched-btn">
            Open in Builder
          </a>
        </div>
      )}
    </div>
  );
}
