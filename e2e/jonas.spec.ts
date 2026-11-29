import { expect, test } from '@playwright/test';

/**
 * Acceptance demo (simulation only): connect the virtual CNC, home, set up the work zero, create an
 * engraving job through the assistant, validate and preview it, approve it and execute it.
 */
test('JONAS: engrave the name into the virtual board end-to-end', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await expect(page.getByTestId('mode-badge')).toHaveText('SIMULATION');
  await page.getByTestId('sim-speed').selectOption('max');

  const machineState = page.getByTestId('machine-state');
  const setup = page.getByRole('region', { name: 'Setup', exact: true });

  // 1. Connect and home (GRBL boots locked in ALARM because homing is enabled).
  await page.getByRole('banner').getByRole('button', { name: 'Connect' }).click();
  await expect(machineState).toHaveText('ALARM', { timeout: 15_000 });
  await setup.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(machineState).toHaveText('IDLE', { timeout: 30_000 });

  // 2. Position over the stock corner, zero X/Y, probe Z with the virtual 10 mm touch plate.
  await setup.getByText('Go (sim)').click();
  await expect(machineState).toHaveText('IDLE', { timeout: 30_000 });
  await page.waitForTimeout(500);
  await setup.getByRole('button', { name: 'Zero X/Y' }).click();
  await setup.getByLabel('Touch plate thickness (mm)').fill('10');
  await setup.getByRole('button', { name: 'Probe Z' }).click();
  await expect(page.getByTestId('ready-badge')).toHaveText('READY', { timeout: 30_000 });

  // 3. Ask the assistant.
  const input = page.getByLabel('Message the assistant');
  await input.fill(
    'Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.',
  );
  await input.press('Enter');
  const messages = page.getByTestId('assistant-messages');
  await expect(messages).toContainText('Created job "Engrave JONAS"', { timeout: 15_000 });
  await expect(messages).toContainText('Validation passed');

  await input.fill('run it');
  await input.press('Enter');
  await expect(messages).toContainText('approve and start it in the Jobs panel', {
    timeout: 15_000,
  });

  // 4. Review, approve and start in the Jobs panel.
  await page.getByRole('tab', { name: /Jobs/ }).click();
  const card = page.getByTestId('approval-card');
  await expect(card).toContainText('pending');
  await expect(page.getByTestId('diagnostics')).toBeVisible();
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(card).toContainText('approved');
  await card.getByLabel(/Spindle switched on manually/).check();
  await card.getByLabel(/Work area clear/).check();
  await card.getByRole('button', { name: 'Start job' }).click();

  // 5. Execution in simulation.
  await expect(page.getByTestId('execution-status')).toContainText('completed', {
    timeout: 120_000,
  });
  await expect(machineState).toHaveText('IDLE', { timeout: 15_000 });

  await page.waitForTimeout(1_000);
  await testInfo.attach('jonas-workspace', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
});
