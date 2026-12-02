/**
 * Hardware mode, end to end, against the GRBL emulator: the real GRBL protocol adapter talks to the
 * digital twin through a line-level transport. No serial port is opened.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JONAS_DEMO_SPEC } from '@envisix/cam';
import { parseSession } from '@envisix/grbl-adapter';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';
import { createHardwareAdapterFactory } from './hardware.ts';
import { harness } from './test-harness.ts';

describe('hardware mode (GRBL emulator)', () => {
  it('discovers and suggests a matching controller while the simulator is active', async () => {
    const h = harness(
      {},
      {
        prepareHardwareAdapter: createHardwareAdapterFactory,
        discoverSerialPorts: async () => [
          { path: 'COM3', vendorId: '0x0403', productId: '6015' },
          { path: 'COM7', vendorId: '1234', productId: '5678' },
        ],
      },
    );
    expect((await h.act('list_serial_ports')).json).toMatchObject({
      suggested: 'COM3',
      ports: [
        { path: 'COM3', matchesProfile: true },
        { path: 'COM7', matchesProfile: false },
      ],
    });
    expect((await h.act('get_workspace_state')).json).toMatchObject({
      mode: 'simulation',
      machine: { state: 'DISCONNECTED' },
    });
  });

  it('switches between disconnected sessions, isolates setup, and starts live disarmed', async () => {
    const h = harness({}, { prepareHardwareAdapter: createHardwareAdapterFactory });
    const live = { mode: 'hardware', serialPort: 'emulator' };
    expect((await h.act('set_machine_mode', live, { as: 'agent' })).json.error).toBe(
      'APPROVAL_REQUIRED',
    );
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    expect((await h.act('set_machine_mode', live)).json.error).toBe('MACHINE_BUSY');
    await h.act('disconnect_machine');
    const job = (await h.act('create_job', JONAS_DEMO_SPEC)).json;
    const requested = await h.act('request_job_execution', { revisionId: job.revisionId });
    expect(requested.json.status).toBe('pending');
    expect((await h.act('set_machine_mode', live)).json).toEqual({
      mode: 'hardware',
      armed: false,
    });
    expect((await h.app.inject({ url: '/api/health' })).json()).toMatchObject({
      mode: 'hardware',
      hardwareArmed: false,
    });
    expect((await h.act('get_workspace_state')).json).toMatchObject({
      machine: { state: 'DISCONNECTED' },
      workspace: { installedTool: null, touchPlateThicknessMm: null },
      simulation: null,
    });
    expect((await h.act('list_approvals')).json).toContainEqual(
      expect.objectContaining({ id: requested.json.id, status: 'invalidated' }),
    );
    expect((await h.act('connect_machine')).json.error).toBe('NOT_ARMED');
    await h.act('arm_hardware', { armed: true });
    await h.act('connect_machine', {}, { advanceMs: 5_000 });
    await h.advance(1_000);
    expect((await h.act('set_machine_mode', { mode: 'simulation' })).json.error).toBe(
      'MACHINE_BUSY',
    );
    await h.act('disconnect_machine');
    expect((await h.act('set_machine_mode', { mode: 'simulation' })).json.mode).toBe('simulation');
    expect((await h.act('get_workspace_state')).json).toMatchObject({
      simulation: { touchPlate: { thicknessMm: 10 } },
      machine: { state: 'DISCONNECTED', flags: { xyHomed: false, zReferenced: false } },
    });
    expect((await h.act('set_machine_mode', live)).json.armed).toBe(false);
  });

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

  it('records the GRBL session when ENVISIX_GRBL_RECORD_DIR is set (B-10)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'envisix-grbl-'));
    try {
      const env = {
        ENVISIX_MACHINE_MODE: 'hardware',
        ENVISIX_SERIAL_PORT: 'emulator',
        ENVISIX_GRBL_RECORD_DIR: dir,
      };
      const h = harness(env, {
        createHardwareAdapter: await createHardwareAdapterFactory(loadConfig(env)),
      });
      await h.act('arm_hardware', { armed: true });
      expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
      await h.act('home_machine', {}, { advanceMs: 60_000 });
      await h.act('disconnect_machine');
      const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
      expect(files).toHaveLength(1);
      const session = parseSession(readFileSync(join(dir, files[0]!), 'utf8'));
      expect(session.events[0]).toMatchObject({ k: 'open' });
      expect(session.events.some((e) => e.k === 'tx' && e.d === '$H')).toBe(true);
      expect(session.events.some((e) => e.k === 'rx' && e.d.startsWith('<'))).toBe(true);
      expect(session.events.at(-1)).toMatchObject({ k: 'close', reason: 'requested' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
