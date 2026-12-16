import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

// Estlcam Gewinde, replayed in the lab: a thread mill drives a helix at the centre of a round
// tap hole, before the part is cut out.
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
const circle = (x: number, y: number, r: number) =>
  ['0', 'CIRCLE', '8', '0', '10', String(x), '20', String(y), '40', String(r)].join('\n');
const dxf = [
  '0',
  'SECTION',
  '2',
  'ENTITIES',
  rect(0, 0, 60, 40),
  circle(30, 20, 2.5),
  '0',
  'ENDSEC',
  '0',
  'EOF',
].join('\n');

describe('thread milling (Estlcam)', () => {
  it('mills the thread with the thread mill before the part is cut out', async () => {
    const h = harness();
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 6,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 1 },
    });
    const saved = await h.act('save_tool', {
      id: 'tm-3',
      name: 'M6 thread mill',
      type: 'thread-mill',
      diameterMm: 3,
      pitchMm: 1,
      threadDiameterMm: 6,
      feedRateMmPerMin: 300,
      plungeRateMmPerMin: 100,
      depthPerPassMm: 1,
    });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect((await h.act('stage_engraving_artwork', { name: 'Nut', dxf })).status).toBe(200);
    const set = await h.act('update_artwork', {
      toolId: 'em-3',
      // The tap hole becomes an object of its own, as a click on it does in the workspace.
      copies: [{ shape: 0, loop: 1 }],
      modes: { '0': 'part', '1': 'thread' },
      tabs: { count: 0 },
      shapeSettings: { '1': { toolId: 'tm-3', depthMm: 6 } },
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect([...set.json.tools].sort()).toEqual(['em-3', 'tm-3']);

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

    let gcode = '';
    for (const toolId of ['em-3', 'tm-3']) {
      const job = await h.act('create_engraving_job', { toolId }, { as: 'agent' });
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      if (toolId === 'tm-3')
        gcode = ((await h.act('get_job', { jobId: job.json.jobId })).json as { gcode: string })
          .gcode;
    }
    const started = await h.act('start_program', {}, { as: 'agent' });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    // The thread before the part is cut out, so the part is still held.
    const steps = started.json.steps as { toolId: string }[];
    expect(steps.map((s) => s.toolId)).toEqual(['tm-3', 'em-3']);
    // Thread radius (6 − 3) / 2 = 1.5 around the centre, one turn per pitch.
    const arcs = gcode.split('\n').filter((l) => /^G3 /.test(l));
    expect(arcs.length).toBeGreaterThan(0);
    for (const arc of arcs) expect(arc).toContain('I-1.5 J0');

    // Outside, right-hand (Estlcam's third thread button): clockwise round the circle.
    const outside = await h.act('update_artwork', {
      shapeSettings: { '1': { thread: 'outside-right' } },
    });
    expect(outside.status, JSON.stringify(outside.json)).toBe(200);
    const shapes = (await h.act('get_artwork', {})).json.shapes as { thread: string }[];
    expect(shapes[1]!.thread).toBe('outside-right');
    const again = await h.act('create_engraving_job', { toolId: 'tm-3' }, { as: 'agent' });
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    const g2 = (
      (await h.act('get_job', { jobId: again.json.jobId })).json as { gcode: string }
    ).gcode
      .split('\n')
      .filter((l) => /^G[23] /.test(l));
    expect(g2.length).toBeGreaterThan(0);
    expect(g2.every((l) => l.startsWith('G2 '))).toBe(true);
  }, 60_000);
});
