import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { harness } from './test-harness.ts';

const dxf = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..',
    'packages',
    'cam',
    'fixtures',
    'spielfiguren.dxf',
  ),
  'utf8',
);
const STOCK = { widthMm: 200, depthMm: 150, thicknessMm: 9, material: 'MDF' };
const SPOILBOARD = { thicknessMm: 9, cutThroughAllowanceMm: 2 };

interface Obj {
  key: string;
  label: string;
  depthMm: number;
  through: boolean;
  tabs: number;
  tabTopDepthMm: number | null;
  lines?: [number, number][];
}

describe('side view (Estlcam Seitenansicht)', () => {
  it('shows how deep each object cuts and where the tabs hold, without making a job', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    await h.act('stage_engraving_artwork', { name: 'Spielfiguren', dxf });
    await h.act('update_artwork', { allModes: 'part' });
    // Shape 0 as a 2 mm pocket, the others stay parts cut through with 3 tabs 3 mm high.
    await h.act('update_artwork', {
      modes: { '0': 'pocket' },
      shapeSettings: { '0': { depthMm: 2 } },
      tabs: { count: 3 },
    });
    const jobsBefore = (await h.act('list_jobs', {})).json;

    const r = await h.act('get_side_view', { includeSegments: true }, { as: 'agent' });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const view = r.json;
    expect(view.stock).toMatchObject({ thicknessMm: 9, xMm: 0, yMm: 0 });
    expect(view.spoilboard).toEqual(SPOILBOARD);
    expect(view.tools).toHaveLength(1);
    const tool = view.tools[0];
    expect(tool.ok).toBe(true);
    const objects = tool.objects as Obj[];
    expect(objects).toHaveLength(9);

    const pocket = objects.find((o) => o.key === 's0')!;
    expect(pocket.depthMm).toBeCloseTo(2, 3);
    expect(pocket.through).toBe(false);
    expect(pocket.tabs).toBe(0);
    expect(pocket.label).toMatch(/Shape 1/);

    const parts = objects.filter((o) => o.key !== 's0');
    for (const p of parts) {
      expect(p.through).toBe(true);
      expect(p.depthMm).toBeGreaterThan(9);
      expect(p.depthMm).toBeLessThanOrEqual(11);
      expect(p.tabs).toBe(3);
      // Tabs 3 mm high, from the bottom of the cut.
      expect(p.tabTopDepthMm).toBeCloseTo(p.depthMm - 3, 3);
    }
    expect(view.maxDepthMm).toBe(tool.depthMm);
    expect(view.throughStock).toBe(true);

    // The moves are the G-code's: feed moves of the pocket stay at or above 2 mm.
    const seg = tool.segments as number[];
    expect(tool.segmentStride).toBe(8);
    const [from, to] = pocket.lines![0]!;
    let deepest = 0;
    for (let i = 0; i < seg.length; i += 8) {
      const line = seg[i + 7]!;
      if (seg[i] === 1 && line >= from && line <= to) deepest = Math.min(deepest, seg[i + 6]!);
    }
    expect(deepest).toBeCloseTo(-2, 3);
    // 3 tabs on each of the 8 parts, their top at the reported depth.
    expect(tool.tabs).toHaveLength(24);
    expect(
      tool.tabs.every((t: { topZ: number }) => Math.abs(t.topZ + parts[0]!.tabTopDepthMm!) < 1e-3),
    ).toBe(true);

    // Read only: no job, no change.
    expect((await h.act('list_jobs', {})).json).toEqual(jobsBefore);
    const lean = (await h.act('get_side_view', {})).json;
    expect(lean.tools[0].segments).toBeUndefined();
  }, 60_000);

  it('lists every tool of the program in its order, cutting through last', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, spoilboard: SPOILBOARD });
    await h.act('stage_engraving_artwork', { name: 'Spielfiguren', dxf });
    await h.act('update_artwork', { allModes: 'part' });
    const set = await h.act('update_artwork', {
      toolId: 'em-3',
      modes: { '0': 'pocket' },
      shapeSettings: { '0': { toolId: 'em-6', depthMm: 1.5 } },
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const view = (await h.act('get_side_view', {})).json;
    expect(view.tools.map((t: { toolId: string }) => t.toolId)).toEqual(['em-6', 'em-3']);
    expect(view.tools[0].objects.map((o: Obj) => o.key)).toEqual(['s0']);
    expect(view.tools[0].depthMm).toBeCloseTo(1.5, 3);
    expect(view.tools[1].objects).toHaveLength(8);
    expect(view.deepestObject.key).not.toBe('s0');
    // Estlcam Preview: the machining time of every tool and in total.
    const times = view.tools.map((t: { estimatedSeconds: number }) => t.estimatedSeconds);
    expect(times.every((t: number) => t > 0)).toBe(true);
    expect(view.estimatedSeconds).toBe(times[0] + times[1]);
  }, 60_000);
  it('shows how deep a V-carve goes (Estlcam: the side view shows the carve depth)', async () => {
    const h = harness();
    await h.act('set_workpiece', { ...STOCK, thicknessMm: 19, spoilboard: SPOILBOARD });
    await h.act('stage_engraving_artwork', { name: 'Spielfiguren', dxf });
    await h.act('update_artwork', { allModes: 'part' });
    const set = await h.act('update_artwork', {
      toolId: 'vbit-adj',
      allModes: 'skip',
      modes: { '0': 'vcarve' },
      depthMm: 15,
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const view = (await h.act('get_side_view', {})).json;
    const carve = (view.tools[0].objects as Obj[]).find((o) => o.key === 's0')!;
    // Deeper allowed than the V needs: the V would be full width at 8.05 mm, but the cone of
    // the 6 mm 60° bit cuts at most 5.2 mm deep; Estlcam stops there too and clears the floor.
    const full = set.json.shapes[0].vcarveFullDepthMm as number;
    expect(full).toBeGreaterThan(4);
    const cone = (6 - 0.2) / 2 / Math.tan(Math.PI / 6);
    expect(carve.depthMm).toBeLessThanOrEqual(cone + 0.05);
    expect(carve.depthMm).toBeGreaterThan(cone - 0.3);
    expect(view.maxDepthMm).toBe(carve.depthMm);
    expect(view.deepestObject.key).toBe('s0');
  }, 60_000);
});
