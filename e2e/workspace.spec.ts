import { expect, test } from '@playwright/test';

test.describe('workspace shell', () => {
  test('shows simulation mode and an online server', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('mode-badge')).toHaveText('SIMULATION');
    await expect(page.getByTestId('server-status')).toContainText('online');
    await expect(page.getByTestId('machine-state')).toBeVisible();
  });

  test('labels software stop distinctly from the physical emergency stop', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Software stop/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /emergency/i })).toHaveCount(0);
    await expect(page.getByText(/Physical E-stop is hardware only/)).toBeVisible();
  });

  test('renders the main workspace areas', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Setup', 'Position', 'Workspace', 'Execution']) {
      await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
    }
    for (const page_ of ['Prepare', 'Operate', 'Jobs', 'CAM', 'Tools']) {
      await expect(page.getByRole('link', { name: page_ })).toBeVisible();
    }
  });

  test('opens console and simulation in the drawer', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Console and simulation' }).click();
    for (const tab of ['Console', 'Simulation']) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible();
    }
  });

  test('has the chat in the same page, without an iframe', async ({ page }) => {
    // A cold dev server compiles the chat on first load; allow for it.
    test.setTimeout(90_000);
    await page.goto('/');
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.locator('.agent-composer-prosemirror')).toBeVisible({ timeout: 60_000 });
  });

  test('fits the page without scrolling the whole window', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Execution' })).toBeInViewport();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
