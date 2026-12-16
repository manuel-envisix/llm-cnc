import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

// Estlcam Automatic → Add corner overcuts, replayed in the lab: a square hole in a square part
// gets an overcut in all four corners, the part none.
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
const dxf = [
  '0',
  'SECTION',
  '2',
  'ENTITIES',
  rect(0, 0, 100, 100),
  rect(20, 20, 50, 50),
  '0',
  'ENDSEC',
  '0',
  'EOF',
].join('\n');

describe('automatic corner overcuts (Estlcam)', () => {
  it('adds overcuts to the inside corners of the listed objects within the angle range', async () => {
    const h = harness();
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 9,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 1 },
    });
    expect((await h.act('stage_engraving_artwork', { name: 'Frame', dxf })).status).toBe(200);
    // The hole as an object of its own, as a click on it gives.
    await h.act('update_artwork', {
      copies: [{ shape: 0, loop: 1 }],
      modes: { '0': 'part', '1': 'cutout' },
      shapeSettings: { '0': { holes: false } },
    });

    // Estlcam refuses without a selection; so does the contract.
    expect((await h.act('update_artwork', { autoOvercuts: { shapes: [] } })).status).toBe(400);

    const set = await h.act('update_artwork', { autoOvercuts: { shapes: [0, 1] } });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    let art = (await h.act('get_artwork', {})).json;
    expect(art.cornerOvercuts['0']).toBeUndefined();
    expect(art.cornerOvercuts['1']).toHaveLength(4);

    // Again: nothing doubles up. Outside the range: nothing is added.
    await h.act('update_artwork', { autoOvercuts: { shapes: [1] } });
    await h.act('update_artwork', {
      autoOvercuts: { shapes: [1], minAngleDeg: 100, maxAngleDeg: 170 },
    });
    art = (await h.act('get_artwork', {})).json;
    expect(art.cornerOvercuts['1']).toHaveLength(4);
  }, 60_000);
});
