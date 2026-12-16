import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

// Estlcam: the Tool next to Schlichten finishes the wall with another tool than the one that
// roughed it, so the program changes tools in between.
const rect = (x0: number, y0: number, x1: number, y1: number) =>
  ['0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1']
    .concat(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ].flatMap(([x, y]) => ['10', String(x), '20', String(y)]),
    )
    .join('\n');
const dxf = ['0', 'SECTION', '2', 'ENTITIES', rect(0, 0, 60, 40), '0', 'ENDSEC', '0', 'EOF'].join(
  '\n',
);

describe('finishing tool (Estlcam: Tool next to Schlichten)', () => {
  it('roughs with the object tool and finishes the wall with the other one afterwards', async () => {
    const h = harness();
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 6,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 1 },
    });
    const saved = await h.act('save_tool', {
      id: 'em-6',
      name: 'End mill 6',
      type: 'flat-end-mill',
      diameterMm: 6,
      feedRateMmPerMin: 1000,
      plungeRateMmPerMin: 300,
      depthPerPassMm: 3,
    });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect((await h.act('stage_engraving_artwork', { name: 'Lid', dxf })).status).toBe(200);
    // Without an allowance the finishing tool has nothing to do.
    const none = await h.act('update_artwork', {
      toolId: 'em-6',
      modes: { '0': 'part' },
      tabs: { count: 0 },
      shapeSettings: { '0': { finishToolId: 'em-3' } },
    });
    expect(none.status, JSON.stringify(none.json)).toBe(200);
    expect(none.json.shapes[0].finishToolId).toBe('em-3');
    expect(none.json.tools).toEqual(['em-6']);
    const set = await h.act('update_artwork', { shapeSettings: { '0': { finishMm: 0.5 } } });
    expect(set.json.tools).toEqual(['em-6', 'em-3']);

    expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
    await h.advance(500);
    expect((await h.act('home_machine', {}, { advanceMs: 60_000 })).status).toBe(200);
    await h.advance(500);
    expect((await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 })).status).toBe(200);
    await h.advance(1_000);
    expect((await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 })).status).toBe(
      200,
    );
    const probe = await h.act('probe_z', { touchPlateThicknessMm: 10 }, { advanceMs: 120_000 });
    expect(probe.status, JSON.stringify(probe.json)).toBe(200);
    await h.advance(5_000);

    const spans: Record<string, number> = {};
    for (const toolId of ['em-6', 'em-3']) {
      const job = await h.act('create_engraving_job', { toolId }, { as: 'agent' });
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      const gcode = ((await h.act('get_job', { jobId: job.json.jobId })).json as { gcode: string })
        .gcode;
      const xs = [...gcode.matchAll(/^G1[^\n]*X(-?[\d.]+)/gm)].map((m) => Number(m[1]));
      spans[toolId] = Math.max(...xs) - Math.min(...xs);
    }
    // Roughing 0.5 mm off the wall with 6 mm: 60 + 6 + 1; finishing at size with 3 mm: 60 + 3.
    expect(spans['em-6']).toBeCloseTo(67, 1);
    expect(spans['em-3']).toBeCloseTo(63, 1);
    const started = await h.act('start_program', {}, { as: 'agent' });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    expect((started.json.steps as { toolId: string }[]).map((s) => s.toolId)).toEqual([
      'em-6',
      'em-3',
    ]);
  }, 60_000);

  it('clears a pocket with the pocketing tool first; the object tool cuts what is left', async () => {
    const h = harness();
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 6,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 1 },
    });
    await h.act('save_tool', {
      id: 'em-12',
      name: 'End mill 12',
      type: 'flat-end-mill',
      diameterMm: 12,
      feedRateMmPerMin: 1200,
      plungeRateMmPerMin: 300,
      depthPerPassMm: 3,
    });
    expect((await h.act('stage_engraving_artwork', { name: 'Tray', dxf })).status).toBe(200);
    await h.act('update_artwork', { toolId: 'em-3', modes: { '0': 'pocket' }, depthMm: 2 });

    expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
    await h.advance(500);
    expect((await h.act('home_machine', {}, { advanceMs: 60_000 })).status).toBe(200);
    await h.advance(500);
    expect((await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 })).status).toBe(200);
    await h.advance(1_000);
    expect((await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 })).status).toBe(
      200,
    );
    const probe = await h.act('probe_z', { touchPlateThicknessMm: 10 }, { advanceMs: 120_000 });
    expect(probe.status, JSON.stringify(probe.json)).toBe(200);
    await h.advance(5_000);

    const lines = async (toolId?: string) => {
      const job = await h.act('create_engraving_job', toolId ? { toolId } : {}, { as: 'agent' });
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      return ((await h.act('get_job', { jobId: job.json.jobId })).json as { gcode: string }).gcode
        .split('\n')
        .filter((l) => l.startsWith('G1')).length;
    };
    const alone = await lines();
    const set = await h.act('update_artwork', {
      shapeSettings: { '0': { pocketToolId: 'em-12' } },
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.shapes[0].pocketToolId).toBe('em-12');
    expect(set.json.tools).toEqual(['em-12', 'em-3']);
    expect(await lines('em-12')).toBeGreaterThan(0);
    expect(await lines('em-3')).toBeLessThan(alone * 0.7);
    const started = await h.act('start_program', {}, { as: 'agent' });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    expect((started.json.steps as { toolId: string }[]).map((s) => s.toolId)).toEqual([
      'em-12',
      'em-3',
    ]);
  }, 60_000);
});
