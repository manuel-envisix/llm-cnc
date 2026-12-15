import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

// The zero tool as Estlcam 12 does it, observed in the Estlcam lab (scripts/estlcam-lab):
// X0 Y0 is the front-left corner of the work area, Center centres the work area on the
// toolpaths, and Margin keeps a distance between the workpiece edges and the outermost toolpath
// edges. The 3 mm tool of the harness cuts a part 3 mm outside its contour.

/** A 40 × 20 mm rectangle as a DXF, one closed polyline on layer 0. */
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

async function staged() {
  const h = harness();
  await h.act('set_workpiece', STOCK);
  const s = await h.act('stage_engraving_artwork', { name: 'Rect', dxf: RECT });
  await h.act('update_artwork', { allModes: 'part' });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return h;
}

describe('zero tool like Estlcam', () => {
  it('moves the workpiece with a clicked zero; Center centres it on the toolpaths again', async () => {
    const h = await staged();
    const clicked = await h.act('update_artwork', { origin: 'stock', stockAtMm: [5, 5] });
    expect(clicked.json.zeroMm).toEqual([5, 5]);
    expect(clicked.json.stockAtMm).toEqual([5, 5]);

    const centred = (await h.act('update_artwork', { zeroCentre: true })).json;
    // Toolpath edges [-3, -3, 43, 23] centred on 200 × 100.
    expect(centred.stockAtMm).toEqual([-80, -40]);
    expect(centred.zeroMm).toEqual([-80, -40]);
    expect(centred.stockPinned).toBe(true);
  }, 60_000);

  it('Center turns an older zero apart from the workpiece back into the workpiece corner', async () => {
    const h = await staged();
    await h.act('update_artwork', { origin: 'centre' });
    const centred = (await h.act('update_artwork', { zeroCentre: true })).json;
    expect(centred.origin).toBe('stock');
    expect(centred.zeroMm).toEqual(centred.stockAtMm);
  }, 60_000);

  it('Margin keeps the distance to the outermost toolpath edge', async () => {
    const h = await staged();
    const ten = (await h.act('update_artwork', { zeroMargin: { leftMm: 10, frontMm: 10 } })).json;
    expect(ten.zeroMm).toEqual([-13, -13]);
    // The cut then starts 10 mm from the left and front edge of the workpiece.
    const job = await h.act('create_engraving_job', {});
    expect(job.status, JSON.stringify(job.json)).toBe(200);
    expect(job.json.summary.bounds.minX).toBeCloseTo(10, 1);
    expect(job.json.summary.bounds.minY).toBeCloseTo(10, 1);

    // Estlcam "R5 F10": 5 mm to the right edge, through the 200 mm width.
    const right = (await h.act('update_artwork', { zeroMargin: { rightMm: 5, frontMm: 10 } })).json;
    expect(right.zeroMm).toEqual([43 + 5 - 200, -13]);

    // Estlcam "B20": only Y moves, X keeps its zero.
    const back = (await h.act('update_artwork', { zeroMargin: { backMm: 20 } })).json;
    expect(back.zeroMm).toEqual([43 + 5 - 200, 23 + 20 - 100]);
  }, 60_000);

  it('Margin with "C" measures to the toolpath centre line', async () => {
    const h = await staged();
    const c = (
      await h.act('update_artwork', {
        zeroMargin: { leftMm: 10, frontMm: 10, centreLine: true },
      })
    ).json;
    // The tool centre runs 1.5 mm outside the part.
    expect(c.zeroMm).toEqual([-11.5, -11.5]);
  }, 60_000);

  it('an engraved outline counts one tool radius to each side', async () => {
    const h = await staged();
    const e = (
      await h.act('update_artwork', {
        allModes: 'outline',
        depthMm: 1,
        zeroMargin: { leftMm: 0, frontMm: 0 },
      })
    ).json;
    expect(e.zeroMm).toEqual([-1.5, -1.5]);
  }, 60_000);

  it('refuses Center when no object has an operation', async () => {
    const h = await staged();
    const r = await h.act('update_artwork', { allModes: 'skip', zeroCentre: true });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('NOTHING_CUT');
  }, 60_000);
});
