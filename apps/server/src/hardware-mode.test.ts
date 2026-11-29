/**
 * Hardware mode, end to end, against the GRBL emulator: the real GRBL protocol adapter talks to the
 * digital twin through a line-level transport. No serial port is opened.
 */
import type { VirtualClock } from '@envisix/machine-core';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createAppContext, type AppContext } from './context.ts';
import { createHardwareAdapterFactory } from './hardware.ts';

let ctx: AppContext | null = null;
afterEach(() => {
  ctx?.close();
  ctx = null;
});

describe('hardware mode (GRBL emulator)', () => {
  it('requires arming, then runs the JONAS job through the GRBL protocol adapter', async () => {
    const config = loadConfig({
      ENVISIX_LOG_LEVEL: 'silent',
      ENVISIX_DATABASE: ':memory:',
      ENVISIX_MACHINE_MODE: 'hardware',
      ENVISIX_SERIAL_PORT: 'emulator',
    });
    ctx = createAppContext(config, {
      manualClock: true,
      createHardwareAdapter: await createHardwareAdapterFactory(config),
    });
    const app = buildApp(ctx);
    const clock = ctx.runtime.clock as VirtualClock;
    const call = async (method: 'GET' | 'POST', url: string, body?: object, advanceMs = 0) => {
      const pending = app.inject({ method, url, ...(body ? { payload: body } : {}) });
      if (advanceMs) {
        await new Promise((r) => setImmediate(r));
        await clock.advanceAsync(advanceMs);
      }
      const res = await pending;
      return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
    };

    expect((await call('GET', '/api/state')).json.mode).toBe('hardware');
    // Not armed: connecting is refused.
    const refused = await call('POST', '/api/machine/connect', {}, 1_000);
    expect(refused.status).toBe(400);
    expect(refused.json.message).toMatch(/not armed/);

    expect((await call('POST', '/api/machine/arm', { armed: true })).json.armed).toBe(true);
    expect((await call('POST', '/api/machine/connect', {}, 5_000)).status).toBe(200);
    await clock.advanceAsync(1_000);
    expect(
      (await call('GET', '/api/machine/settings/compare', undefined, 500)).json.mismatches,
    ).toEqual([]);
    expect((await call('POST', '/api/machine/home', {}, 60_000)).status).toBe(200);
    await clock.advanceAsync(1_000);

    // Operator jogs to the stock corner (emulated stock at machine X-255 Y-290), lowers Z, zeroes, probes.
    await call(
      'POST',
      '/api/machine/jog',
      { machineTarget: { X: -255, Y: -290 }, feedRateMmPerMin: 2000 },
      30_000,
    );
    await call('POST', '/api/machine/jog', { distance: { Z: -35 }, feedRateMmPerMin: 250 }, 30_000);
    expect((await call('POST', '/api/machine/zero', { axes: ['X', 'Y'] }, 1_000)).status).toBe(200);
    const probe = await call('POST', '/api/machine/probe-z', { touchPlateThicknessMm: 10 }, 60_000);
    expect(probe.status, JSON.stringify(probe.json)).toBe(200);
    await clock.advanceAsync(2_000);
    const machine = (await call('GET', '/api/state')).json.machine;
    expect(machine.notReadyReasons).toEqual([]);

    // The installed tool is not assumed in hardware mode.
    await call('POST', '/api/tools/install', { toolId: 'em-3' });
    await call('POST', '/api/machine/probe-z', { touchPlateThicknessMm: 10 }, 60_000);
    await clock.advanceAsync(2_000);
    expect((await call('GET', '/api/state')).json.machine.ready).toBe(true);

    const reply = await call('POST', '/api/assistant/messages', {
      text: 'Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.',
    });
    expect(reply.json.text).toMatch(/Validation passed/);
    await call('POST', '/api/assistant/messages', { text: 'run it' });
    const [approval] = (await call('GET', '/api/approvals')).json;
    expect((await call('POST', `/api/approvals/${approval.id}/approve`)).status).toBe(200);
    expect(
      (await call('POST', `/api/approvals/${approval.id}/start`, { spindleConfirmed: true }))
        .status,
    ).toBe(200);

    let execution = null;
    for (let i = 0; i < 400 && execution?.status !== 'completed'; i++) {
      await clock.advanceAsync(1_000);
      [execution] = (await call('GET', '/api/executions')).json;
      if (execution?.status === 'failed') break;
    }
    expect(execution?.status, JSON.stringify(execution)).toBe('completed');
    expect(execution.completedLines).toBe(execution.totalLines);
    await app.close();
  }, 120_000);
});
