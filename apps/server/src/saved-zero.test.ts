import { describe, expect, it } from 'vitest';
import { harness, type Harness } from './test-harness.ts';

const machine = async (h: Harness) => (await h.act('get_workspace_state')).json.machine;

async function homed(h: Harness) {
  expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('home_machine', {}, { advanceMs: 60_000 })).status).toBe(200);
  await h.advance(500);
}

describe('saved X/Y work zero', () => {
  it('is kept as machine coordinates and restored after homing without moving', async () => {
    const h = harness();
    await homed(h);
    // Nothing saved yet, and no zero to save.
    expect((await h.act('restore_work_zero')).status).toBe(409);
    expect((await h.act('save_work_zero', {})).status).toBe(409);

    // Move to the usual spot, set the zero there, keep it.
    const move = await h.act(
      'jog_machine',
      { machineTarget: { X: -200, Y: -150 }, feedRateMmPerMin: 3000 },
      { advanceMs: 30_000 },
    );
    expect(move.status, JSON.stringify(move.json)).toBe(200);
    await h.advance(500);
    expect((await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 })).status).toBe(
      200,
    );
    await h.advance(300);
    const saved = await h.act('save_work_zero', {});
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(saved.json.savedZero).toMatchObject({ x: -200, y: -150 });
    expect((await h.act('get_workspace_state')).json.workspace.savedZero).toMatchObject({
      x: -200,
      y: -150,
    });

    // Homing drops the zero; restoring brings it back at the same machine position, no motion.
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.advance(500);
    const before = await machine(h);
    expect(before.flags.workOffsetValid).toBe(false);
    const restored = await h.act('restore_work_zero', {}, { advanceMs: 2_000 });
    expect(restored.status, JSON.stringify(restored.json)).toBe(200);
    await h.advance(500);
    const after = await machine(h);
    expect(after.flags.workOffsetValid).toBe(true);
    expect(after.status.wco.x).toBeCloseTo(-200, 2);
    expect(after.status.wco.y).toBeCloseTo(-150, 2);
    expect(after.status.mpos.x).toBeCloseTo(before.status.mpos.x, 2);
    expect(after.status.mpos.y).toBeCloseTo(before.status.mpos.y, 2);
    // Z is not restored: it follows the tool.
    expect(after.flags.zReferenced).toBe(false);
  }, 180_000);

  it('needs X/Y homed, and can be forgotten', async () => {
    const h = harness();
    await homed(h);
    await h.act(
      'jog_machine',
      { machineTarget: { X: -120, Y: -90 }, feedRateMmPerMin: 3000 },
      { advanceMs: 30_000 },
    );
    await h.advance(500);
    await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 });
    await h.advance(300);
    expect((await h.act('save_work_zero', {})).status).toBe(200);

    // After a reset in motion the position is lost: restoring is refused until homed.
    await h.act('jog_machine', { distance: { X: -50 }, feedRateMmPerMin: 600 });
    await h.advance(200);
    await h.act('soft_reset', {});
    await h.advance(1_000);
    expect((await machine(h)).flags.xyHomed).toBe(false);
    const refused = await h.act('restore_work_zero');
    expect(refused.status).not.toBe(200);

    const cleared = await h.act('save_work_zero', { clear: true });
    expect(cleared.json.savedZero).toBeNull();
    expect((await h.act('get_workspace_state')).json.workspace.savedZero).toBeNull();
  }, 180_000);
});

describe('go to X0 Y0 with an unreferenced Z', () => {
  it('needs the operator to confirm the tool is clear, then moves in X and Y only', async () => {
    const h = harness();
    await homed(h);
    await h.act(
      'jog_machine',
      { machineTarget: { X: -200, Y: -150 }, feedRateMmPerMin: 3000 },
      { advanceMs: 30_000 },
    );
    await h.advance(500);
    await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 });
    await h.advance(300);
    await h.act('save_work_zero', {});
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.advance(500);
    expect((await h.act('restore_work_zero', {}, { advanceMs: 2_000 })).status).toBe(200);
    await h.advance(500);
    const before = await machine(h);
    expect(before.flags.zReferenced).toBe(false);
    expect(before.ready).toBe(false);

    // No safe height without a Z reference: the operator has to vouch for the tool.
    const refused = await h.act('go_to_work_zero', {});
    expect(refused.status).toBe(409);
    expect(refused.json.error).toBe('TOOL_CLEARANCE_UNCONFIRMED');

    const go = await h.act('go_to_work_zero', { confirmToolClear: true }, { advanceMs: 60_000 });
    expect(go.status, JSON.stringify(go.json)).toBe(200);
    await h.advance(500);
    const after = await machine(h);
    expect(after.status.mpos.x).toBeCloseTo(-200, 1);
    expect(after.status.mpos.y).toBeCloseTo(-150, 1);
    // Z is untouched: no lift, no plunge.
    expect(after.status.mpos.z).toBeCloseTo(before.status.mpos.z, 2);
  }, 180_000);

  it('is still refused when X/Y is not homed or the zero is not set', async () => {
    const h = harness();
    expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
    await h.advance(500);
    const r = await h.act('go_to_work_zero', { confirmToolClear: true });
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('NOT_READY');
  }, 60_000);
});
