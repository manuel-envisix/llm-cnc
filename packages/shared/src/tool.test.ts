import { describe, expect, it } from 'vitest';
import { cuttingData, presetMaterials, ToolSchema } from './tool.ts';

const tool = {
  feedRateMmPerMin: 800,
  plungeRateMmPerMin: 200,
  depthPerPassMm: 1,
  materials: [
    { material: 'MDF', depthPerPassMm: 1.5, stepoverPercent: 45 },
    { material: 'Hardwood', feedRateMmPerMin: 520, depthPerPassMm: null },
  ],
};

describe('cuttingData', () => {
  it('uses the tool defaults without a matching material row', () => {
    const c = cuttingData(tool, 'Aluminium');
    expect(c).toMatchObject({ feedRateMmPerMin: 800, depthPerPassMm: 1, stepoverPercent: 40 });
    expect(c.material).toBeNull();
    expect(c.source).toMatchObject({ depthPerPassMm: 'tool', stepoverPercent: 'default' });
  });

  it('takes the material row, case-insensitively, and falls back per value', () => {
    const c = cuttingData(tool, ' mdf ');
    expect(c).toMatchObject({ material: 'MDF', depthPerPassMm: 1.5, feedRateMmPerMin: 800 });
    expect(c.source).toMatchObject({ depthPerPassMm: 'material', feedRateMmPerMin: 'tool' });
    // An empty value in the row falls back to the tool default.
    const h = cuttingData(tool, 'Hardwood');
    expect(h).toMatchObject({ feedRateMmPerMin: 520, depthPerPassMm: 1 });
  });

  it('lets a job override depth per pass and feed', () => {
    const c = cuttingData(tool, 'MDF', { depthPerPassMm: 3, feedRateMmPerMin: null });
    expect(c.depthPerPassMm).toBe(3);
    expect(c.source.depthPerPassMm).toBe('job');
    expect(c.source.feedRateMmPerMin).toBe('tool');
  });
});

describe('ToolSchema and presets', () => {
  it('rejects a material listed twice', () => {
    const r = ToolSchema.safeParse({
      id: 'em-3',
      name: '3 mm',
      type: 'flat-end-mill',
      diameterMm: 3,
      materials: [{ material: 'MDF' }, { material: 'mdf' }],
    });
    expect(r.success).toBe(false);
  });

  it('derives material rows from the tool, within its diameter', () => {
    const rows = presetMaterials({
      type: 'flat-end-mill',
      diameterMm: 3,
      feedRateMmPerMin: 800,
      plungeRateMmPerMin: 200,
    });
    expect(rows.map((r) => r.material)).toEqual([
      'MDF',
      'Plywood',
      'Softwood',
      'Hardwood',
      'Acrylic',
      'HDPE',
    ]);
    expect(rows[0]).toMatchObject({ depthPerPassMm: 1.5, feedRateMmPerMin: 800 });
    expect(rows[3]).toMatchObject({ depthPerPassMm: 0.6, feedRateMmPerMin: 520 });
    expect(rows.every((r) => (r.depthPerPassMm ?? 0) <= 3)).toBe(true);
  });
});
