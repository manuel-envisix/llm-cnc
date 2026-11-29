import { expect, test } from '@playwright/test';

/**
 * Acceptance demo (simulation only): set up the virtual CNC in the GUI, ask the embedded
 * Agent-Native chat for the engraving job, then review, approve and execute it in the GUI.
 * The chat runs the offline model, so no AI provider is needed.
 */
test('JONAS: engrave the name into the virtual board end-to-end', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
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

  // 3. Ask the agent in the embedded native chat.
  const chat = page.frameLocator('[data-testid="agent-chat"]');
  const composer = chat.getByRole('textbox').first();
  await expect(composer).toBeEditable({ timeout: 60_000 });
  await composer.click();
  await composer.pressSequentially(
    'Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.',
  );
  await composer.press('Enter');
  await expect(chat.getByText(/Created job "Engrave JONAS"/)).toBeVisible({ timeout: 60_000 });
  await expect(chat.getByText(/Validation passed/)).toBeVisible();

  // The workspace follows the agent: the new job is selected and previewed.
  await page.getByRole('tab', { name: /Jobs/ }).click();
  await expect(page.getByRole('region', { name: 'Job details' })).toContainText('Engrave JONAS');

  // 4. Request, approve and start in the GUI (local approval).
  await page.getByRole('button', { name: 'Request execution' }).click();
  const card = page.getByTestId('approval-card');
  await expect(card).toContainText('pending');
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
