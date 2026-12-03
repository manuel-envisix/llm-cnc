/**
 * Spoilboard (Opferplatte): cutting through the stock with an explicit cut-through allowance,
 * against the simulated machine (virtual clock, no hardware).
 */
import { describe, expect, it } from 'vitest';
import { harness, type Harness } from './test-harness.ts';

const state = async (h: Harness) => (await h.act('get_workspace_state')).json;
const STOCK = { widthMm: 235, depthMm: 145, thicknessMm: 19, material: 'wood' };
const SPOILBOARD = { thicknessMm: 12, cutThroughAllowanceMm: 0.5 };
const cutThrough = (z: number) => `G21 G90\nG0 X10 Y10 Z5\nG1 Z${z} F300\nG1 X40 F600\nG0 Z5\nM30`;
const codes = (validation: { report: { diagnostics: { code: string }[] } }) =>
  validation.report.diagnostics.map((d) => d.code);

async function prepareMachine(h: Harness) {
  expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('home_machine', {}, { advanceMs: 60_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 })).status).toBe(200);
  await h.advance(1_000);
  await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 });
  const probe = await h.act('probe_z', { touchPlateThicknessMm: 10 }, { advanceMs: 120_000 });
  expect(probe.status, JSON.stringify(probe.json)).toBe(200);
  await h.advance(5_000);
  expect((await state(h)).machine.ready).toBe(true);
}

async function runJob(h: Harness, revisionId: string) {
  const approval = (await h.act('request_job_execution', { revisionId })).json;
  expect((await h.act('approve_job', { approvalId: approval.id })).status).toBe(200);
  const started = await h.act('start_job', {
    approvalId: approval.id,
    spindleConfirmed: true,
    areaClear: true,
  });
  expect(started.status, JSON.stringify(started.json)).toBe(200);
  for (let t = 0; t < 10 * 60_000; t += 10_000) {
    await h.advance(10_000);
    const [latest] = (await h.act('list_executions')).json;
    if (latest && latest.status !== 'running') return latest;
  }
  return (await h.act('list_executions')).json[0];
}

describe('spoilboard', () => {
  it('stores the spoilboard and refuses unsafe allowances', async () => {
    const h = harness();
    const saved = await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect((await h.act('get_workpiece')).json).toEqual({ ...STOCK, spoilboard: SPOILBOARD });
    for (const bad of [
      { thicknessMm: 12, cutThroughAllowanceMm: 0 },
      { thicknessMm: 12, cutThroughAllowanceMm: 5 },
      { thicknessMm: 1.2, cutThroughAllowanceMm: 0.5 },
    ]) {
      const res = await h.act('set_workpiece', { ...STOCK, spoilboard: bad });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await h.act('get_workpiece')).json.spoilboard).toEqual(SPOILBOARD);
    // Omitting the spoilboard removes it.
    await h.act('set_workpiece', STOCK);
    expect((await h.act('get_workpiece')).json).toEqual(STOCK);
  });

  it('rests the simulated stock on the spoilboard and the spoilboard on the table', async () => {
    const h = harness();
    const before = (await state(h)).simulation;
    expect(before.spoilboard).toBeNull();
    expect(before.stock.origin.z).toBe(before.tableZ);
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    const after = (await state(h)).simulation;
    expect(after.spoilboard).toEqual(SPOILBOARD);
    expect(after.bedZ).toBe(after.tableZ + 12);
    expect(after.stock.origin.z).toBe(after.tableZ + 12);
  });

  it('without a spoilboard refuses −19.5 mm on 19 mm stock, as before', async () => {
    const h = harness();
    await prepareMachine(h);
    const imported = await h.act('import_gcode', { name: 'through', gcode: cutThrough(-19.5) });
    expect(imported.json.validation.ok).toBe(false);
    expect(codes(imported.json.validation)).toContain('CUT_THROUGH_STOCK');
  });

  it('with a 0.5 mm allowance accepts −19.5 mm, refuses −20 mm and cuts through in the twin', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    await prepareMachine(h);
    // Z0 is the stock top on the spoilboard.
    const sim = (await state(h)).simulation;
    expect(sim.stock.origin.z + 19).toBeCloseTo(sim.tableZ + 31);

    const tooDeep = await h.act('import_gcode', { name: 'too deep', gcode: cutThrough(-20) });
    expect(tooDeep.json.validation.ok).toBe(false);
    expect(codes(tooDeep.json.validation)).toContain('CUT_BEYOND_SPOILBOARD_ALLOWANCE');

    const imported = await h.act('import_gcode', { name: 'through', gcode: cutThrough(-19.5) });
    expect(imported.json.validation.ok, JSON.stringify(imported.json.validation)).toBe(true);
    expect(codes(imported.json.validation)).toContain('CUT_INTO_SPOILBOARD');

    const execution = await runJob(h, imported.json.revisionId);
    expect(execution.status, JSON.stringify(execution)).toBe('completed');

    // The cut reaches the stock bottom: the heightmap shows it as cut through.
    const hm = (await h.app.inject({ url: '/api/sim/heightmap' })).json();
    const depth = Buffer.from(hm.data, 'base64');
    expect(depth.reduce((m, d) => Math.max(m, d), 0)).toBe(255);
    const kinds = (await state(h)).simulation.warnings.map((w: { kind: string }) => w.kind);
    expect(kinds).toContain('cut-into-spoilboard');
    expect(kinds).not.toContain('spoilboard-too-deep');
    expect(kinds).not.toContain('table-collision');
    expect(kinds).not.toContain('cut-below-stock');
  }, 120_000);

  it('refuses to start an approved cut-through after the spoilboard was removed', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    await prepareMachine(h);
    const imported = await h.act('import_gcode', { name: 'through', gcode: cutThrough(-19.5) });
    const approval = (
      await h.act('request_job_execution', { revisionId: imported.json.revisionId })
    ).json;
    expect((await h.act('approve_job', { approvalId: approval.id })).status).toBe(200);
    await h.act('set_workpiece', STOCK);
    const started = await h.act('start_job', {
      approvalId: approval.id,
      spindleConfirmed: true,
      areaClear: true,
    });
    expect(started.status).toBe(409);
    expect(started.json.error).toBe('VALIDATION_FAILED');
    expect((await h.act('list_executions')).json).toEqual([]);
  }, 60_000);
});
