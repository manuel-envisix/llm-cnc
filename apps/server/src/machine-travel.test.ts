import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';
import { createAppContext } from './context.ts';
import { harness, type Harness } from './test-harness.ts';

const state = async (h: Harness) => (await h.act('get_workspace_state')).json;
const machineX = async (h: Harness) => (await state(h)).machine.status.mpos.x as number;

async function homed(h: Harness) {
  expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('home_machine', {}, { advanceMs: 60_000 })).status).toBe(200);
  await h.advance(500);
}

/** Jogs X to machine `target` with ordinary jogs (inside the travel). */
async function jogTo(h: Harness, target: number) {
  const r = await h.act(
    'jog_machine',
    { machineTarget: { X: target }, feedRateMmPerMin: 3000 },
    { advanceMs: 20_000 },
  );
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  await h.advance(500);
}

describe('travel calibration', () => {
  it('reports the travel per axis; only X (homing toward +) can be calibrated', async () => {
    const h = harness();
    const t = (await h.act('get_machine_travel')).json;
    expect(t.axes.map((a: { axis: string; travelMm: number }) => [a.axis, a.travelMm])).toEqual([
      ['X', 270],
      ['Y', 300],
      ['Z', 100],
    ]);
    expect(t.axes.map((a: { calibratable: boolean }) => a.calibratable)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('jogs past the far end of X in short steps, then saves the measured travel', async () => {
    const h = harness();
    await homed(h);
    await jogTo(h, -269.5);
    // An ordinary jog stays inside the travel.
    const plain = await h.act('jog_machine', { distance: { X: -2 }, feedRateMmPerMin: 300 });
    expect(plain.status).not.toBe(200);
    expect(JSON.stringify(plain.json)).toContain('OUT_OF_ENVELOPE');

    for (let i = 0; i < 2; i++) {
      const step = await h.act(
        'calibration_jog',
        { axis: 'X', distanceMm: -5, feedRateMmPerMin: 500 },
        { advanceMs: 5_000 },
      );
      expect(step.status, JSON.stringify(step.json)).toBe(200);
      await h.advance(300);
    }
    expect(await machineX(h)).toBeCloseTo(-279.5, 1);

    const saved = await h.act('set_machine_travel', { axis: 'X', travelMm: 279.5 });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(saved.json.controllerSetting).toBe('$130=279.5');
    expect(saved.json.axes[0]).toMatchObject({ axis: 'X', travelMm: 279.5, calibrated: true });
    // Jogs now use the new travel.
    const inside = await h.act(
      'jog_machine',
      { distance: { X: 1 }, feedRateMmPerMin: 300 },
      { advanceMs: 2_000 },
    );
    expect(inside.status, JSON.stringify(inside.json)).toBe(200);
  }, 120_000);

  it('keeps calibration jogs short, X only, and away from the agent', async () => {
    const h = harness();
    await homed(h);
    const long = await h.act('calibration_jog', {
      axis: 'X',
      distanceMm: -10,
      feedRateMmPerMin: 300,
    });
    expect(long.status).toBe(400);
    const y = await h.act('calibration_jog', { axis: 'Y', distanceMm: 1, feedRateMmPerMin: 300 });
    expect(y.status).not.toBe(200);
    expect(JSON.stringify(y.json)).toContain('negative direction');
    const agent = await h.act(
      'calibration_jog',
      { axis: 'X', distanceMm: -1, feedRateMmPerMin: 300 },
      { as: 'agent-approved' },
    );
    expect(agent.status).not.toBe(200);
    const agentSave = await h.act(
      'set_machine_travel',
      { axis: 'X', travelMm: 280 },
      { as: 'agent-approved' },
    );
    expect(agentSave.status).not.toBe(200);
    // Not past the far end plus the calibration range.
    expect((await h.act('set_machine_travel', { axis: 'X', travelMm: 400 })).status).toBe(400);
    expect((await h.act('set_machine_travel', { axis: 'Y', travelMm: 305 })).status).toBe(400);
  }, 120_000);

  it('needs X/Y homed for calibration jogs', async () => {
    const h = harness();
    expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
    await h.advance(500);
    await h.act('unlock_machine', {}, { advanceMs: 1_000 });
    const r = await h.act('calibration_jog', { axis: 'X', distanceMm: -1, feedRateMmPerMin: 300 });
    expect(r.status).not.toBe(200);
  });

  it('loads the saved travel at start-up', () => {
    const dir = mkdtempSync(join(tmpdir(), 'envisix-travel-'));
    const env = {
      ENVISIX_LOG_LEVEL: 'silent',
      ENVISIX_DATABASE: join(dir, 'db.sqlite'),
      ENVISIX_AGENT_TOKEN: 'test-agent-token-0123456789',
    };
    try {
      const first = createAppContext(loadConfig(env), { manualClock: true });
      first.machineTravel.set('X', 278);
      first.close();
      const second = createAppContext(loadConfig(env), { manualClock: true });
      const x = second.profile.axes.X.travelMm;
      second.close();
      expect(x).toBe(278);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('software stop', () => {
  it('keeps the homed position and full jog speed when the machine came to rest', async () => {
    const h = harness();
    await homed(h);
    await h.act('jog_machine', { distance: { X: -60 }, feedRateMmPerMin: 600 });
    await h.advance(300);
    expect((await state(h)).machine.state).toBe('JOGGING');

    const stop = await h.act('software_stop', {});
    expect(stop.status, JSON.stringify(stop.json)).toBe(200);
    await h.advance(1_500);
    const after = (await state(h)).machine;
    expect(after.state).toBe('IDLE');
    expect(after.flags.xyHomed).toBe(true);
    expect(after.alarm).toBeNull();

    // No slow mode: a fast jog keeps its feed (unhomed jogs are capped at a quarter of the top speed).
    const hold = await h.act('jog_hold_start', { axis: 'X', direction: 1, feedRateMmPerMin: 3000 });
    await h.act('cancel_jog');
    expect(hold.status, JSON.stringify(hold.json)).toBe(200);
    expect(hold.json.feedRateMmPerMin).toBeGreaterThan(1500);
  }, 120_000);
});
