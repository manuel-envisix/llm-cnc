import { expect, test } from '@playwright/test';

test.describe('probe in the 3D workspace (B-04)', () => {
  test('editing a probe dimension updates the 3D label', async ({ page }) => {
    await page.goto('/');
    const label = page.getByTestId('workspace-probe');
    await expect(label).toContainText('50 × 50 × 10 mm');
    await expect(page.getByTestId('workspace-probe-offsets')).toContainText('Z 10');

    await page.getByRole('tab', { name: 'Workpiece & tools' }).click();
    const library = page.getByRole('region', { name: 'Probe library' });
    const editor = page.locator('[aria-label="Probe editor"]');
    const setHeight = async (value: string) => {
      await library.getByRole('button', { name: /^Edit Generic Z touch plate/ }).click();
      await editor.getByLabel('Height', { exact: true }).fill(value);
      await editor.getByRole('button', { name: 'Save probe' }).click();
      await expect(editor).toHaveCount(0);
    };
    try {
      await setHeight('12');
      await expect(label).toContainText('50 × 50 × 12 mm');
    } finally {
      await setHeight('10');
    }
    await expect(label).toContainText('50 × 50 × 10 mm');
  });
});
