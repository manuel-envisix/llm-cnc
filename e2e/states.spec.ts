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

test.describe('machine states', () => {
  test('an alarm shows the next step with Unlock and Home', async ({ page, request }) => {
    test.setTimeout(120_000);
    await act(request, 'set_sim_speed', { speed: 'max' });
    if ((await state(request)) === 'DISCONNECTED') await act(request, 'connect_machine');
    await expect.poll(() => state(request), { timeout: 20_000 }).not.toBe('CONNECTING');
    if ((await state(request)) === 'ALARM') await act(request, 'unlock_machine');
    await act(request, 'home_machine');
    await expect.poll(() => state(request), { timeout: 30_000 }).toBe('IDLE');

    await page.goto('/prepare');
    await act(request, 'inject_sim_failure', { kind: 'limit-switch', axis: 'X' });
    const banner = page.getByTestId('alarm-banner');
    await expect(banner).toContainText('Alarm', { timeout: 60_000 });
    await expect(banner.getByRole('button', { name: 'Unlock' })).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Home' })).toBeVisible();

    // The console stays usable in ALARM (docs/machine-state-model.md).
    await page.getByRole('button', { name: 'Console and simulation' }).click();
    await expect(page.getByRole('tab', { name: 'Console' })).toBeVisible();

    await banner.getByRole('button', { name: 'Unlock' }).click();
    await expect(banner).toHaveCount(0, { timeout: 15_000 });
    await act(request, 'home_machine');
    await expect.poll(() => state(request), { timeout: 30_000 }).toBe('IDLE');
  });
});

test.describe('emergency page', () => {
  test('is served by the machine server and shows the controls', async ({ page }) => {
    await page.goto(`${SERVER}/emergency`);
    await expect(page.getByRole('button', { name: 'Feed hold' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Software stop' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reset' })).toBeVisible();
    await expect(page.getByText(/not an emergency stop/)).toBeVisible();
    await expect(page.locator('#state')).not.toHaveText('…', { timeout: 10_000 });
  });
});
