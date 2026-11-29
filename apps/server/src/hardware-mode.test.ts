/**
 * Hardware mode, end to end, against the GRBL emulator: the real GRBL protocol adapter talks to the
 * digital twin through a line-level transport. No serial port is opened.
 */
import { JONAS_DEMO_SPEC } from '@envisix/cam';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';
import { createHardwareAdapterFactory } from './hardware.ts';
import { harness } from './test-harness.ts';

describe('hardware mode (GRBL emulator)', () => {
  it('requires arming, then runs the JONAS job through the GRBL protocol adapter', async () => {
    const env = { ENVISIX_MACHINE_MODE: 'hardware', ENVISIX_SERIAL_PORT: 'emulator' };
    const h = harness(env, {
      createHardwareAdapter: await createHardwareAdapterFactory(loadConfig(env)),
    });

    expect((await h.act('get_workspace_state')).json.mode).toBe('hardware');
    const refused = await h.act('connect_machine', {}, { advanceMs: 1_000 });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toBe('NOT_ARMED');

    expect((await h.act('arm_hardware', { armed: true })).json.armed).toBe(true);
    expect((await h.act('connect_machine', {}, { advanceMs: 5_000 })).status).toBe(200);
    await h.advance(1_000);
    expect(
      (await h.act('compare_machine_settings', {}, { advanceMs: 500 })).json.mismatches,
    ).toEqual([]);
    expect((await h.act('home_machine', {}, { advanceMs: 60_000 })).status).toBe(200);
    await h.advance(1_000);

    // Operator jogs to the stock corner (emulated stock at machine X-255 Y-290), lowers Z, zeroes.
    await h.act(
      'jog_machine',
      { machineTarget: { X: -255, Y: -290 }, feedRateMmPerMin: 2000 },
      { advanceMs: 30_000 },
    );
    await h.act(
      'jog_machine',
      { distance: { Z: -35 }, feedRateMmPerMin: 250 },
      { advanceMs: 30_000 },
    );
    expect((await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 1_000 })).status).toBe(
      200,
    );

    // The installed tool is not assumed in hardware mode; then probe Z.
    await h.act('install_tool', { toolId: 'em-3' });
    const probe = await h.act('probe_z', { touchPlateThicknessMm: 10 }, { advanceMs: 60_000 });
    expect(probe.status, JSON.stringify(probe.json)).toBe(200);
    await h.advance(2_000);
    expect((await h.act('get_workspace_state')).json.machine.ready).toBe(true);

    const job = (await h.act('create_job', JONAS_DEMO_SPEC, { as: 'agent' })).json;
    expect(job.validation.ok).toBe(true);
    const approval = (
      await h.act('request_job_execution', { revisionId: job.revisionId }, { as: 'agent' })
    ).json;
    expect((await h.act('approve_job', { approvalId: approval.id })).status).toBe(200);
    expect(
      (
        await h.act('start_job', {
          approvalId: approval.id,
          spindleConfirmed: true,
          areaClear: true,
        })
      ).status,
    ).toBe(200);

    let execution = null;
    for (let i = 0; i < 400 && execution?.status !== 'completed'; i++) {
      await h.advance(1_000);
      [execution] = (await h.act('list_executions')).json;
      if (execution?.status === 'failed') break;
    }
    expect(execution?.status, JSON.stringify(execution)).toBe('completed');
    expect(execution.completedLines).toBe(execution.totalLines);
  }, 120_000);
});
