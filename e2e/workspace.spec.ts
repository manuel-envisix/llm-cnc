import { expect, test, type APIRequestContext } from '@playwright/test';

// Simulation only. Never run against a server that may be in live mode.
const SERVER = 'http://127.0.0.1:4100';

async function act(request: APIRequestContext, name: string, body: object = {}) {
  const r = await request.post(`${SERVER}/api/actions/${name}`, { data: body });
  return { status: r.status(), json: await r.json().catch(() => null) };
}

async function state(request: APIRequestContext): Promise<string> {
  return (await act(request, 'get_workspace_state')).json.machine.state;
}

test.describe('workspace shell', () => {
  test('shows simulation mode and an online server', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('mode-badge')).toHaveText('SIMULATION');
    await expect(page.getByTestId('server-status')).toContainText('online');
    await expect(page.getByTestId('machine-state')).toBeVisible();
  });

  test('labels software stop distinctly from the physical emergency stop', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const note = page.getByText(/Emergency: the physical E-stop on the machine/);
    const noEmergencyButton = () =>
      expect(page.getByRole('button', { name: /emergency/i })).toHaveCount(0);

    // Idle, the slim bar keeps the E-stop note but has no stop buttons.
    await page.goto('/');
    await expect(note).toBeVisible({ timeout: 60_000 });
    await noEmergencyButton();

    // An alarm brings back the full bar with Software stop (simulator only).
    await act(request, 'set_sim_speed', { speed: 'max' });
    if ((await state(request)) === 'DISCONNECTED') await act(request, 'connect_machine');
    await expect.poll(() => state(request), { timeout: 20_000 }).not.toBe('CONNECTING');
    if ((await state(request)) !== 'ALARM') {
      await act(request, 'inject_sim_failure', { kind: 'limit-switch', axis: 'X' });
    }
    await expect.poll(() => state(request), { timeout: 20_000 }).toBe('ALARM');
    await expect(page.getByRole('button', { name: /Software stop/ })).toBeVisible({
      timeout: 15_000,
    });
    await noEmergencyButton();
    await expect(note).toBeVisible();

    await act(request, 'unlock_machine');
    await act(request, 'home_machine');
    await expect.poll(() => state(request), { timeout: 30_000 }).toBe('IDLE');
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
