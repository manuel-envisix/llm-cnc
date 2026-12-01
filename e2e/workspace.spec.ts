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
    for (const tab of ['Assistant', 'Workpiece & tools', 'Camera', 'Console', 'Simulation']) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible();
    }
  });

  test('embeds the Agent-Native chat in the Assistant tab', async ({ page }) => {
    // A cold agent dev server compiles the chat on first load; allow for it.
    test.setTimeout(90_000);
    await page.goto('/');
    await expect(page.getByTestId('agent-chat')).toHaveAttribute('src', /:4200\/chat/);
    await expect(
      page.frameLocator('[data-testid="agent-chat"]').getByRole('textbox').first(),
    ).toBeVisible({ timeout: 60_000 });
  });
});
