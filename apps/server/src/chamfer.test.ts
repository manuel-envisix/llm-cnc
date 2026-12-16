import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

// Estlcam Fase, replayed in the lab: a chamfer width on a part shows a grey band inside its edge,
// and the chamfer needs a chamfering tool; a flat end mill gets "has a chamfer but no suitable tool".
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

describe('chamfer (Estlcam Fase)', () => {
  it('cuts the chamfer with its V-bit in a job of its own, before the part is cut free', async () => {
    const h = harness();
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 6,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 1 },
    });
    const saved = await h.act('save_tool', {
      id: 'vb-90',
      name: 'V-bit 90°',
      type: 'v-bit',
      diameterMm: 6,
      angleDeg: 90,
      feedRateMmPerMin: 600,
      plungeRateMmPerMin: 200,
      depthPerPassMm: 2,
    });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect((await h.act('stage_engraving_artwork', { name: 'Lid', dxf })).status).toBe(200);
    // A chamfer without a tool: the object warns, nothing else changes.
    const bare = await h.act('update_artwork', {
      toolId: 'em-3',
      modes: { '0': 'part' },
      tabs: { count: 0 },
      shapeSettings: { '0': { chamferMm: 1 } },
    });
    expect(bare.status, JSON.stringify(bare.json)).toBe(200);
    expect(bare.json.shapes[0].chamferMm).toBe(1);
    expect(bare.json.shapes[0].warning).toContain('no chamfer tool');
    expect(bare.json.tools).toEqual(['em-3']);

    const set = await h.act('update_artwork', {
      shapeSettings: { '0': { chamferToolId: 'vb-90' } },
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.shapes[0].warning).toBeUndefined();
    expect([...set.json.tools].sort()).toEqual(['em-3', 'vb-90']);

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

    const gcodes: Record<string, string> = {};
    for (const toolId of ['em-3', 'vb-90']) {
      const job = await h.act('create_engraving_job', { toolId }, { as: 'agent' });
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      gcodes[toolId] = (
        (await h.act('get_job', { jobId: job.json.jobId })).json as { gcode: string }
      ).gcode;
    }
    const started = await h.act('start_program', {}, { as: 'agent' });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    const steps = started.json.steps as { toolId: string }[];
    expect(steps.map((s) => s.toolId)).toEqual(['vb-90', 'em-3']);

    // A 90° V-bit goes as deep as the chamfer is wide, on the edge of the part.
    const chamfer = gcodes['vb-90']!;
    const depths = [...chamfer.matchAll(/^G1[^\n]*Z(-[\d.]+)/gm)].map((m) => Number(m[1]));
    expect(Math.min(...depths)).toBeCloseTo(-1, 3);
    const xs = [...chamfer.matchAll(/^G1[^\n]*X(-?[\d.]+)/gm)].map((m) => Number(m[1]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(60, 2);
    // The part's own cut stays with the end mill, outside the edge.
    const part = gcodes['em-3']!;
    const px = [...part.matchAll(/^G1[^\n]*X(-?[\d.]+)/gm)].map((m) => Number(m[1]));
    expect(Math.max(...px) - Math.min(...px)).toBeCloseTo(63, 2);

    // 0 takes the chamfer away again.
    const off = await h.act('update_artwork', { shapeSettings: { '0': { chamferMm: 0 } } });
    expect(off.json.shapes[0].chamferMm).toBe(0);
    expect(off.json.tools).toEqual(['em-3']);
  }, 60_000);
});
