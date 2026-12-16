import { describe, expect, it } from 'vitest';
import { analyzeArtwork, artworkGeometry, artworkToolpaths, vDepthForWidth } from './artwork.ts';
import { generateJob } from './generate.ts';

const rect = (x: number, y: number, w: number, h: number) =>
  `<polygon points="${x},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h}"/>`;
/** Drawing units are mm here (width 100 → scale 1). */
const svg = (...shapes: string[]) => `<svg>${shapes.join('')}</svg>`;

const flat3 = { type: 'flat-end-mill' as const, diameterMm: 3 };
const vbit60 = { type: 'v-bit' as const, diameterMm: 6, angleDeg: 60, tipDiameterMm: 0 };
const base = { depthPerPassMm: 1, stepoverPercent: 40, modes: [], defaultMode: 'outline' as const };

describe('artwork geometry', () => {
  it('groups outlines with their holes into shapes, in reading order', () => {
    // A frame (square with a square hole) on the right, a solid bar on the left.
    const geo = artworkGeometry(
      svg(rect(60, 0, 40, 40), rect(70, 10, 20, 20), rect(0, 0, 10, 40)),
      100,
    );
    expect(geo.regions).toHaveLength(2);
    expect(geo.regions[0]!.loops).toHaveLength(1);
    expect(geo.regions[1]!.loops).toHaveLength(2);
    expect(geo.regions[1]!.areaMm2).toBeCloseTo(1600 - 400, 0);
  });
});

describe('artwork toolpaths', () => {
  it('pockets a shape from the inside out without leaving it', () => {
    const geo = artworkGeometry(svg(rect(0, 0, 100, 20)), 100);
    const { paths, diagnostics } = artworkToolpaths(geo, {
      ...base,
      tool: flat3,
      depthMm: 2,
      defaultMode: 'pocket',
    });
    expect(diagnostics).toEqual([]);
    const xs = paths.flatMap((p) => p.points.map(([x]) => x));
    const ys = paths.flatMap((p) => p.points.map(([, y]) => y));
    // Tool centre keeps the radius (1.5 mm) from the edge: exact outer edge.
    expect(Math.min(...xs)).toBeGreaterThan(1.4);
    expect(Math.max(...xs)).toBeLessThan(98.6);
    expect(Math.min(...ys)).toBeGreaterThan(1.4);
    expect(Math.max(...ys)).toBeLessThan(18.6);
    expect(Math.min(...xs)).toBeLessThan(1.7);
    // Two depth passes (1 mm per pass).
    expect(new Set(paths.map((p) => p.depthMm))).toEqual(new Set([1, 2]));
  });

  it('V-carves to the depth that matches the stroke width', () => {
    // A 4 mm wide bar: full V depth = 2 / tan(30°) ≈ 3.46 mm.
    const geo = artworkGeometry(svg(rect(0, 0, 100, 4)), 100);
    const { paths } = artworkToolpaths(geo, {
      ...base,
      tool: vbit60,
      depthMm: 10,
      defaultMode: 'vcarve',
    });
    const deepest = Math.max(...paths.map((p) => p.depthMm));
    expect(deepest).toBeGreaterThan(3.3);
    expect(deepest).toBeLessThan(vDepthForWidth(vbit60, 4) + 0.01);
    // Shallow levels are cut first.
    const depths = [...paths].sort((a, b) => a.stage - b.stage).map((p) => p.depthMm);
    expect(depths).toEqual([...depths].sort((a, b) => a - b));
  });

  it('caps the V-carve depth and refuses V-carving without a V-bit', () => {
    const geo = artworkGeometry(svg(rect(0, 0, 100, 10)), 100);
    const capped = artworkToolpaths(geo, {
      ...base,
      tool: vbit60,
      depthMm: 1,
      defaultMode: 'vcarve',
    });
    expect(Math.max(...capped.paths.map((p) => p.depthMm))).toBeCloseTo(1, 5);
    const refused = artworkToolpaths(geo, {
      ...base,
      tool: flat3,
      depthMm: 1,
      defaultMode: 'vcarve',
    });
    expect(refused.diagnostics[0]?.code).toBe('VCARVE_NEEDS_VBIT');
  });

  it('spaces the flat floor of a wide V-carve by the stepover (Estlcam Räumzustellung)', () => {
    // 20 mm wide, capped at 1 mm: the floor is cleared in Linear rows (Estlcam's preview).
    const geo = artworkGeometry(svg(rect(0, 0, 100, 20)), 100);
    const levels = (vcarveFloorStepMm?: number) => {
      const { paths } = artworkToolpaths(geo, {
        ...base,
        tool: vbit60,
        depthMm: 1,
        defaultMode: 'vcarve',
        ...(vcarveFloorStepMm !== undefined ? { vcarveFloorStepMm } : {}),
      });
      const rows = paths
        .filter((p) => p.depthMm > 0.999 && !p.closed)
        .flatMap((p) => p.points.map(([, y]) => y.toFixed(3)));
      return new Set(rows).size;
    };
    const fine = levels(0.5);
    const coarse = levels(2);
    expect(fine).toBeGreaterThan(coarse * 3);
    expect(coarse).toBeGreaterThan(2);
  });

  it('applies modes per shape and skips shapes', () => {
    const geo = artworkGeometry(svg(rect(0, 0, 20, 20), rect(40, 0, 20, 20)), 60);
    const { paths } = artworkToolpaths(geo, {
      ...base,
      tool: flat3,
      depthMm: 0.5,
      modes: ['skip', 'outline'],
    });
    expect(paths).toHaveLength(1);
    expect(Math.min(...paths[0]!.points.map(([x]) => x))).toBeCloseTo(40, 1);
  });
});

describe('artwork analysis', () => {
  it('flags thin strokes for a flat tool and suggests V-carving with a V-bit', () => {
    // Thin 2 mm bar and a wide 12 mm bar.
    const geo = artworkGeometry(svg(rect(0, 0, 40, 2), rect(0, 20, 40, 12)), 40);
    const flat = analyzeArtwork(geo, flat3, 0.5);
    const [wide, thin] = [...flat.regions].sort((a, b) => b.strokeWidthMm - a.strokeWidthMm);
    expect(thin!.pocketLoss).toBeGreaterThan(0.9);
    expect(thin!.suggestedMode).toBe('outline');
    expect(thin!.notes.join(' ')).toMatch(/fills this/);
    expect(wide!.pocketLoss).toBeLessThan(0.1);
    expect(wide!.suggestedMode).toBe('pocket');
    expect(flat.recommendations.join(' ')).toMatch(/V-bit/);

    const v = analyzeArtwork(geo, vbit60, 1);
    expect(v.regions.every((r) => r.suggestedMode === 'vcarve')).toBe(true);
    expect(v.suggestedDepthMm).toBeGreaterThan(0);
  });

  it('generates G-code for an artwork operation', () => {
    const r = generateJob({
      version: 1,
      name: 'logo',
      stock: { widthMm: 120, depthMm: 60, thicknessMm: 19 },
      tool: vbit60,
      cutting: { feedRateMmPerMin: 600, plungeRateMmPerMin: 150, depthPerPassMm: 1, safeZMm: 5 },
      operations: [
        {
          type: 'engrave-artwork',
          svg: svg(rect(0, 0, 100, 4)),
          widthMm: 100,
          depthMm: 2,
          defaultMode: 'vcarve',
        },
      ],
    });
    expect(r.ok).toBe(true);
    expect(r.summary.bounds?.minZ).toBeCloseTo(-2, 5);
  });
});
