import { test, expect } from '@playwright/test';

// Verifies the core behaviour of the pill filters: the week-grouped dropdowns
// stay in place (the app does not collapse into a flat list) and rows are
// narrowed to the selected level. Assumes the seeded dev DB (npm run db:setup).
// Lives on /cuts — the IA restructure made the homepage the swing Builder and
// moved the week-grouped calendar there.
test.describe('tournament pill filters', () => {
  test('switching a level pill off keeps the week dropdowns and filters rows', async ({ page }) => {
    await page.goto('/cuts?year=2026');

    const weeks = page.locator('details[data-week-key]');
    await expect(weeks.first()).toBeVisible();

    // ATP and Challenger start lit; switching ATP off leaves Challenger only.
    await page.getByRole('button', { name: 'ATP', exact: true }).click();

    // Week dropdowns are still the layout (not replaced by the flat search list).
    await expect(weeks.first()).toBeVisible();
    await expect(page.locator('[data-search]:visible')).toHaveCount(0);

    // Every week starts open; confirm the first visible week's rows are all Challenger.
    const firstWeek = page.locator('details[data-week-key]:visible').first();
    const visibleRows = firstWeek.locator('[data-week-row]:visible');
    const count = await visibleRows.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      await expect(visibleRows.nth(i)).toHaveAttribute('data-level-cat', 'Challenger');
    }
  });
});
