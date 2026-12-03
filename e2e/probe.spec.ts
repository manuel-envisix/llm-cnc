import { expect, test } from '@playwright/test';

test.describe('probe in the 3D workspace (B-04)', () => {
  test('editing a probe dimension updates the 3D label', async ({ page }) => {
    // Runs after the JONAS job: the carved workspace makes the first load slower on CI runners.
    test.setTimeout(120_000);
    await page.goto('/');
    const label = page.getByTestId('workspace-probe');
    await expect(label).toContainText('50 × 50 × 10 mm', { timeout: 30_000 });
    await expect(page.getByTestId('workspace-probe-offsets')).toContainText('Z 10');

    await page.getByRole('tab', { name: 'Workpiece & tools' }).click();
    const library = page.getByRole('region', { name: 'Probe library' });
    const editor = page.locator('[aria-label="Probe editor"]');
    const setHeight = async (value: string) => {
      await library.getByRole('button', { name: /^Edit Generic Z touch plate/ }).click();
      await editor.getByLabel('Height', { exact: true }).fill(value);
      await editor.getByRole('button', { name: 'Save probe' }).click();
      try {
        await expect(editor).toHaveCount(0, { timeout: 20_000 });
      } catch {
        // Say why the save did not go through (error toast or the editor's validation message).
        const toasts = await page
          .getByRole('status')
          .innerText()
          .catch(() => '');
        const form = await editor.innerText().catch(() => '');
        throw new Error(
          `The probe editor stayed open after saving height ${value}.\nToasts: ${toasts}\nEditor: ${form}`,
        );
      }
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
