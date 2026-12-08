import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

/** Two 20 × 20 mm squares as a DXF: shape 0 at x 0..20, shape 1 at x 40..60. */
const square = (x: number) =>
  [
    '0',
    'LWPOLYLINE',
    '8',
    '0',
    '90',
    '4',
    '70',
    '1',
    ...[
      [x, 0],
      [x + 20, 0],
      [x + 20, 20],
      [x, 20],
    ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
  ].join('\n');
const DXF = [
  '0',
  'SECTION',
  '2',
  'ENTITIES',
  square(0),
  square(40),
  '0',
  'ENDSEC',
  '0',
  'EOF',
].join('\n');
const STOCK = {
  widthMm: 200,
  depthMm: 100,
  thicknessMm: 9,
  material: 'MDF',
  spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 1 },
};
type Shape = {
  index: number;
  mode: string;
  depthMm: number | null;
  depthSource: string;
  ownDepthMm: number | null;
  tabs?: { count: number; widthMm: number; heightMm: number };
};

async function staged() {
  const h = harness();
  await h.act('set_workpiece', STOCK);
  const s = await h.act('stage_engraving_artwork', { name: 'Squares', dxf: DXF });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return h;
}

describe('per-object settings (CAM objects)', () => {
  it('gives an engraving object its own depth; the others need the job depth', async () => {
    const h = await staged();
    const u = await h.act('update_artwork', {
      modes: { '0': 'pocket', '1': 'outline' },
      shapeSettings: { '0': { depthMm: 4 } },
    });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    let shapes = u.json.shapes as Shape[];
    expect(shapes[0]).toMatchObject({ depthMm: 4, depthSource: 'shape', ownDepthMm: 4 });
    // No job depth yet: the outline has none, so the job cannot be made.
    expect(shapes[1]).toMatchObject({ depthMm: null, depthSource: 'missing' });
    expect(u.json.depthRequired).toBe(true);
    const refused = await h.act('create_engraving_job', {});
    expect(refused.status).not.toBe(200);
    expect(JSON.stringify(refused.json)).toContain('shape(s) 2');

    const withJob = await h.act('update_artwork', { depthMm: 1 });
    shapes = withJob.json.shapes as Shape[];
    expect(shapes[1]).toMatchObject({ depthMm: 1, depthSource: 'job' });
    expect(withJob.json.depthRequired).toBe(false);
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    expect(job.json.summary.bounds.minZ).toBeCloseTo(-4, 3);

    // null clears the own depth: back to the job depth.
    const cleared = await h.act('update_artwork', { shapeSettings: { '0': { depthMm: null } } });
    expect((cleared.json.shapes as Shape[])[0]).toMatchObject({ depthMm: 1, depthSource: 'job' });
    expect(cleared.json.shapeSettings).toEqual({});
  }, 60_000);

  it('gives a part its own tabs', async () => {
    const h = await staged();
    const u = await h.act('update_artwork', {
      allModes: 'part',
      tabs: { count: 3, widthMm: 4, heightMm: 3 },
      shapeSettings: { '1': { tabs: { count: 1, heightMm: 5 } } },
    });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    const shapes = u.json.shapes as Shape[];
    expect(shapes[0]).toMatchObject({ depthSource: 'through', tabs: { count: 3, heightMm: 3 } });
    expect(shapes[1]).toMatchObject({ tabs: { count: 1, widthMm: 4, heightMm: 5 } });
    const marks = u.json.tabMarks as { region: number }[];
    expect(marks.filter((m) => m.region === 0)).toHaveLength(3);
    expect(marks.filter((m) => m.region === 1)).toHaveLength(1);
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
  }, 60_000);

  it('refuses settings for a shape that does not exist', async () => {
    const h = await staged();
    const r = await h.act('update_artwork', { shapeSettings: { '7': { depthMm: 2 } } });
    expect(r.status).not.toBe(200);
    expect(JSON.stringify(r.json)).toContain('SHAPE_UNKNOWN');
  }, 60_000);
});
