import { expect, test } from '@playwright/test';

test.describe('keyboard only', () => {
  test('reaches every page from the header and shows a focus ring', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/prepare');
    const nav = page.getByRole('navigation', { name: 'Pages' });
    await expect(nav).toBeVisible({ timeout: 60_000 });
    const link = (name: string) => nav.getByRole('link', { name });

    // A cold dev server hydrates late and can drop focus set before that, so retry until it sticks.
    await expect(async () => {
      await link('Prepare').focus();
      await expect(link('Prepare')).toBeFocused({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    for (const [name, path] of [
      ['Operate', '/operate'],
      ['Jobs', '/jobs'],
      ['CAM', '/cam'],
      ['Tools', '/workshop'],
    ] as const) {
      await page.keyboard.press('Tab');
      await expect(link(name)).toBeFocused();
      const ring = await link(name).evaluate((el) => {
        const s = getComputedStyle(el);
        return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
      });
      expect(ring.style).toBe('solid');
      expect(ring.width).toBeGreaterThanOrEqual(3);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await link(name).focus();
    }
  });

  test('opens the machine menu and the console with the keyboard', async ({ page }) => {
    await page.goto('/prepare');
    const mode = page.getByTestId('mode-badge');
    await expect(mode).toBeVisible({ timeout: 60_000 });
    await mode.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Machine' })).toBeVisible();
    await page.keyboard.press('Enter');
    const console_ = page.getByRole('button', { name: 'Console and simulation' });
    await console_.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: 'Console' })).toBeVisible();
  });
});
