// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Timeline } from './SwingsView';

// jsdom has no layout, so no scrollIntoView.
Element.prototype.scrollIntoView = vi.fn();

const counts = Array.from({ length: 53 }, (_, i) => (i % 5) + 1);

function setup(over: Partial<Parameters<typeof Timeline>[0]> = {}) {
  const onJumpYear = vi.fn();
  const onSelect = vi.fn();
  render(
    <Timeline
      year={2026}
      prevYear={2025}
      nextYear={2027}
      onJumpYear={onJumpYear}
      selectedWeek={10}
      weekCounts={counts}
      onSelect={onSelect}
      {...over}
    />,
  );
  return { onJumpYear, onSelect };
}

describe('Timeline across seasons', () => {
  it('runs on into the next season and back into the previous one', () => {
    setup();
    expect(screen.getByText(/^Jan ’27/)).toBeTruthy();
    expect(screen.getByText(/^Oct ’25/)).toBeTruthy();
    expect(screen.getByLabelText(/Week of Jan 4, 2027 — opens 2027/)).toBeTruthy();
  });

  it('tapping a neighbouring-season week opens that season on that week', () => {
    const { onJumpYear, onSelect } = setup();
    fireEvent.click(screen.getByLabelText(/Week of Jan 11, 2027/));
    expect(onJumpYear).toHaveBeenCalledWith(2027, 2);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(/Week of Dec 22, 2025/));
    expect(onJumpYear).toHaveBeenCalledWith(2025, 52);
  });

  it('still selects weeks of the current season normally', () => {
    const { onSelect, onJumpYear } = setup();
    fireEvent.click(screen.getByLabelText(/Week of Mar 16 —/));
    expect(onSelect).toHaveBeenCalledWith(11);
    expect(onJumpYear).not.toHaveBeenCalled();
  });

  it('shows no extension where the site has no neighbouring season', () => {
    setup({ prevYear: null, nextYear: null });
    expect(screen.queryByText(/’27/)).toBeNull();
    expect(screen.queryByText(/’25/)).toBeNull();
  });
});
