import { expect, test, type APIRequestContext } from '@playwright/test';

// Simulation only (CI). Never run against a server that may be in live mode.
const SERVER = 'http://127.0.0.1:4100';

async function act(request: APIRequestContext, name: string, body: object = {}) {
  const r = await request.post(`${SERVER}/api/actions/${name}`, { data: body });
  return { status: r.status(), json: await r.json().catch(() => null) };
}

async function machine(request: APIRequestContext) {
  return (await act(request, 'get_workspace_state')).json.machine;
}

async function untilIdle(request: APIRequestContext) {
  await expect.poll(async () => (await machine(request)).state, { timeout: 20_000 }).toBe('IDLE');
}

const machineX = async (request: APIRequestContext) =>
  (await act(request, 'get_machine_position')).json.machine.x as number;
const machineXY = async (request: APIRequestContext) => {
  const m = (await act(request, 'get_machine_position')).json.machine;
  return { x: m.x as number, y: m.y as number };
};

test.describe('jogging (press and hold)', () => {
  test('a click jogs one step, a long press moves until released', async ({ page, request }) => {
    test.setTimeout(120_000);
    const health = await (await request.get(`${SERVER}/api/health`)).json();
    expect(health.mode).toBe('simulation');
    await act(request, 'set_sim_speed', { speed: 'realtime' });
    if ((await machine(request)).state === 'DISCONNECTED') {
      await act(request, 'connect_machine');
    }
    if (!(await machine(request)).flags.xyHomed) await act(request, 'home_machine');
    await untilIdle(request);

    await page.goto('/');
    const jog = page.getByRole('region', { name: 'Position', exact: true });
    await jog.getByLabel('Jog step').selectOption('1');
    await expect(jog.getByLabel('Jog step').locator('option', { hasText: 'Hold' })).toHaveCount(0);
    const left = jog.getByRole('button', { name: 'Jog X- (left)' });
    await expect(left).toBeEnabled();
    await left.hover();

    // Short press: exactly one step.
    let before = await machineX(request);
    await page.mouse.down();
    await page.waitForTimeout(80);
    await page.mouse.up();
    await untilIdle(request);
    expect(before - (await machineX(request))).toBeCloseTo(1, 2);

    // Long press: continuous jog while held, stopped on release.
    before = await machineX(request);
    await page.mouse.down();
    await expect
      .poll(async () => (await machine(request)).state, { timeout: 10_000 })
      .toBe('JOGGING');
    await page.waitForTimeout(1_200);
    await page.mouse.up();
    await untilIdle(request);
    const held = before - (await machineX(request));
    expect(held).toBeGreaterThan(1.5);

    // Keyboard: tap = one step, hold = continuous.
    await jog.getByRole('button', { name: /^Keys/ }).click();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    before = await machineX(request);
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(80);
    await page.keyboard.up('ArrowLeft');
    await untilIdle(request);
    expect(before - (await machineX(request))).toBeCloseTo(1, 2);

    before = await machineX(request);
    await page.keyboard.down('ArrowLeft');
    await expect
      .poll(async () => (await machine(request)).state, { timeout: 10_000 })
      .toBe('JOGGING');
    await page.waitForTimeout(1_200);
    await page.keyboard.up('ArrowLeft');
    await untilIdle(request);
    expect(before - (await machineX(request))).toBeGreaterThan(1.5);

    // Digits pick the step, + / − the feed.
    await page.keyboard.press('2');
    await expect(jog.getByLabel('Jog step')).toHaveValue('2');
    const feed = jog.getByLabel('Jog feed');
    const feedBefore = Number(await feed.inputValue());
    await page.keyboard.press('-');
    expect(Number(await feed.inputValue())).toBeLessThan(feedBefore);
    await page.keyboard.press('+');
    expect(Number(await feed.inputValue())).toBe(feedBefore);

    // Diagonal button: one step on both axes.
    let p0 = await machineXY(request);
    await jog.getByRole('button', { name: 'Jog X- Y+ (left, back)' }).click();
    await untilIdle(request);
    let p1 = await machineXY(request);
    expect(p0.x - p1.x).toBeCloseTo(2, 2);
    expect(p1.y - p0.y).toBeCloseTo(2, 2);

    // Two keys together: a diagonal step.
    p0 = p1;
    await page.keyboard.down('ArrowLeft');
    await page.keyboard.down('ArrowUp');
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.up('ArrowUp');
    await untilIdle(request);
    p1 = await machineXY(request);
    expect(p0.x - p1.x).toBeCloseTo(2, 2);
    expect(p1.y - p0.y).toBeCloseTo(2, 2);
  });
});
