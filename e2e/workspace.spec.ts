import { expect, test } from '@playwright/test';

test.describe('workspace shell', () => {
  test('shows simulation mode and an online server', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('mode-badge')).toHaveText('SIMULATION');
    await expect(page.getByTestId('server-status')).toContainText('Server: online');
    await expect(page.getByTestId('server-status')).toContainText('Machine: DISCONNECTED');
  });

  test('labels software stop distinctly from the physical emergency stop', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Software stop' })).toBeVisible();
    await expect(page.getByRole('button', { name: /emergency/i })).toHaveCount(0);
  });

  test('renders the main workspace panels', async ({ page }) => {
    await page.goto('/');
    for (const name of [
      'Position',
      'Jog',
      'Jobs',
      'Tools',
      'Workspace',
      'Execution',
      'Camera',
      'Assistant',
    ]) {
      await expect(page.getByRole('region', { name })).toBeVisible();
    }
  });
});
