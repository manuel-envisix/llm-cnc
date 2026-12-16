import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

// Estlcam Anfahrpunkt: "can't be combined with tabs" (replayed in the lab: the lead-in takes the
// tab away).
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

describe('lead-in and tabs (Estlcam)', () => {
  it('a lead-in takes the tabs of its part away, tabs placed by hand take the lead-in away', async () => {
    const h = harness();
    await h.act('set_workpiece', {
      widthMm: 200,
      depthMm: 150,
      thicknessMm: 9,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 2 },
    });
    await h.act('stage_engraving_artwork', { name: 'Lead', dxf });
    await h.act('update_artwork', { allModes: 'part', tabPoints: { '0': [[30, 0]] } });
    let art = (await h.act('get_artwork', {})).json;
    expect(art.tabPoints['0']).toHaveLength(1);

    await h.act('update_artwork', {
      startPoints: { '0': [[60, 20]] },
      leadPoints: { '0': [[70, 20]] },
    });
    art = (await h.act('get_artwork', {})).json;
    expect(art.tabPoints['0']).toBeUndefined();
    expect(art.shapeSettings['0'].tabs.count).toBe(0);
    expect(art.leadPoints['0']).toEqual([[70, 20]]);

    await h.act('update_artwork', { tabPoints: { '0': [[30, 40]] } });
    art = (await h.act('get_artwork', {})).json;
    expect(art.tabPoints['0']).toEqual([[30, 40]]);
    expect(art.leadPoints['0']).toBeUndefined();
  }, 60_000);
});
