import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

/** A 40 × 20 mm rectangle as a DXF (one closed polyline on layer 0). */
const RECT = [
  '0',
  'SECTION',
  '2',
  'ENTITIES',
  '0',
  'LWPOLYLINE',
  '8',
  '0',
  '90',
  '4',
  '70',
  '1',
  ...[
    [0, 0],
    [40, 0],
    [40, 20],
    [0, 20],
  ].flatMap(([x, y]) => ['10', String(x), '20', String(y)]),
  '0',
  'ENDSEC',
  '0',
  'EOF',
].join('\n');
const STOCK = {
  widthMm: 200,
  depthMm: 100,
  thicknessMm: 6,
  material: 'MDF',
  spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 1 },
};
type Diagnostic = { severity: string; code: string };

async function staged() {
  const h = harness();
  await h.act('set_workpiece', STOCK);
  const s = await h.act('stage_engraving_artwork', { name: 'Rect', dxf: RECT });
  await h.act('update_artwork', { allModes: 'part' });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return h;
}

describe('tabs and the zero point of an artwork job', () => {
  it('reports every tab, evenly spaced, on the tool path around the part', async () => {
    const h = await staged();
    expect((await h.act('get_artwork', {})).json.tabMarks ?? []).toHaveLength(0);
    await h.act('update_artwork', { tabs: { count: 3 } });
    const art = (await h.act('get_artwork', { includeGeometry: true })).json;
    expect(art.shapes[0].mode).toBe('part');
    expect(art.tabMarks).toHaveLength(3);
    // On the tool path: 1.5 mm (the tool radius) outside the 40 × 20 rectangle.
    for (const t of art.tabMarks as { x: number; y: number }[]) {
      const dx = Math.max(-t.x, t.x - 40, 0);
      const dy = Math.max(-t.y, t.y - 20, 0);
      expect(Math.hypot(dx, dy)).toBeCloseTo(1.5, 1);
    }
    // update_artwork answers without geometry but still with the tabs.
    const u = await h.act('update_artwork', { tabs: { count: 2 } });
    expect(u.json.tabMarks).toHaveLength(2);
    // The job stores them for the 3D view.
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const preview = await h.act('get_job_preview', { revisionId: job.json.revisionId });
    expect(preview.json.tabs).toHaveLength(2);
    // Estlcam measures the 3 mm tab height from the bottom of the cut (0.5 mm into the spoilboard).
    expect(preview.json.tabs[0].topZ).toBeCloseTo(-3.5);
  }, 60_000);

  it('centres the drawing on the workpiece by default', async () => {
    const h = await staged();
    const art = (await h.act('get_artwork', {})).json;
    expect(art.origin).toBe('stock');
    expect(art.zeroMm).toEqual([-80, -40]);
    const job = await h.act('create_engraving_job', {});
    // Bounds include the tool radius: path 1.5 mm outside the part, plus 1.5 mm.
    expect(job.json.summary.bounds.minX).toBeCloseTo(80 - 3, 1);
  }, 60_000);

  it('puts X0 Y0 on the drawing: front-left, centre or a clicked point', async () => {
    const h = await staged();
    const bounds = async (change: object) => {
      const u = await h.act('update_artwork', change);
      expect(u.status, JSON.stringify(u.json)).toBe(200);
      const job = await h.act('create_engraving_job', {});
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      return job.json;
    };
    const frontLeft = await bounds({ origin: 'front-left' });
    expect(frontLeft.summary.bounds.minX).toBeCloseTo(-3, 1);
    expect(frontLeft.summary.bounds.minY).toBeCloseTo(-3, 1);
    // The outline is not checked: where the stock lies relative to X0 Y0 is unknown.
    expect((frontLeft.validation.diagnostics as Diagnostic[]).map((d) => d.code)).not.toContain(
      'CUT_OUTSIDE_STOCK',
    );

    const centre = await bounds({ origin: 'centre' });
    expect(centre.summary.bounds.minX).toBeCloseTo(-23, 1);
    expect(centre.summary.bounds.maxX).toBeCloseTo(23, 1);

    const point = await bounds({ originPoint: [10, 5] });
    expect(point.summary.bounds.minX).toBeCloseTo(-13, 1);
    expect((await h.act('get_artwork', {})).json).toMatchObject({
      origin: 'point',
      zeroMm: [10, 5],
    });
  }, 60_000);
});

describe('a job made for another stock thickness', () => {
  it('fails validation until it is generated again', async () => {
    const h = await staged();
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    const codes = async (revisionId: string) =>
      ((await h.act('validate_job', { revisionId })).json.report.diagnostics as Diagnostic[])
        .filter((d) => d.severity === 'error')
        .map((d) => d.code);
    expect(await codes(job.json.revisionId)).not.toContain('STOCK_THICKNESS_CHANGED');

    // The board turns out to be 8 mm, not 9 mm: the old job (through depth 6.2, tabs) is stale.
    await h.act('set_workpiece', { ...STOCK, thicknessMm: 8 });
    expect(await codes(job.json.revisionId)).toContain('STOCK_THICKNESS_CHANGED');

    const again = await h.act('create_engraving_job', {});
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    expect(await codes(again.json.revisionId)).not.toContain('STOCK_THICKNESS_CHANGED');
  }, 60_000);
});
