import { describe, expect, it } from 'vitest';
import {
  artworkGeometry,
  artworkTabMarks,
  artworkToolpaths,
  depthFor,
  layoutGeometry,
  tabsFor,
} from './artwork.ts';

const rect = (x: number, y: number, w: number, h: number) =>
  `<polygon points="${x},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h}"/>`;
const svg = (...shapes: string[]) => `<svg>${shapes.join('')}</svg>`;
const flat3 = { type: 'flat-end-mill' as const, diameterMm: 3 };

/** Deepest cut of the paths of one shape (by its x range in the drawing). */
const deepestIn = (
  paths: { points: [number, number][]; depthMm: number }[],
  x0: number,
  x1: number,
) =>
  Math.max(
    ...paths
      .filter((p) => p.points.every(([x]) => x >= x0 - 2 && x <= x1 + 2))
      .map((p) => p.depthMm),
  );

describe('per-object depth and tabs', () => {
  // Two 20 × 20 squares: shape 0 at x 0..20, shape 1 at x 40..60.
  const geo = artworkGeometry(svg(rect(0, 0, 20, 20), rect(40, 0, 20, 20)), 60);

  it('cuts each object at its own depth, the others at the job depth', () => {
    const { paths, diagnostics } = artworkToolpaths(geo, {
      tool: flat3,
      depthMm: 1,
      depthPerPassMm: 1,
      stepoverPercent: 40,
      modes: ['outline', 'pocket'],
      defaultMode: 'outline',
      regionDepthMm: { 1: 4 },
    });
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(deepestIn(paths, 0, 20)).toBe(1);
    expect(deepestIn(paths, 40, 60)).toBe(4);
    // The 4 mm pocket is cut in passes of 1 mm.
    const levels = new Set(paths.filter((p) => p.points[0]![0] >= 38).map((p) => p.depthMm));
    expect([...levels].sort()).toEqual([1, 2, 3, 4]);
  });

  it('gives a copy the depth and tabs of its source unless it has its own', () => {
    const laid = layoutGeometry(geo, [1], { '2': { dxMm: 0, dyMm: 40, rotateDeg: 0 } });
    const copy = laid.regions[2]!;
    expect(copy.copyOf).toBe(1);
    const options = {
      depthMm: 1,
      regionDepthMm: { 1: 4 },
      tabs: { count: 3, widthMm: 6, heightMm: 3 },
    };
    expect(depthFor(copy, options)).toBe(4);
    expect(depthFor(copy, { ...options, regionDepthMm: { 1: 4, 2: 2 } })).toBe(2);
    expect(tabsFor(copy, { ...options, regionTabs: { 1: { count: 1 } } })).toEqual({
      count: 1,
      widthMm: 6,
      heightMm: 3,
    });
  });

  it('uses each part’s own tab count and height', () => {
    const options = {
      tool: flat3,
      depthMm: 1,
      depthPerPassMm: 3,
      stepoverPercent: 40,
      modes: ['part', 'part'] as const,
      defaultMode: 'part' as const,
      throughDepthMm: 9.5,
      stockThicknessMm: 9,
      tabs: { count: 3, widthMm: 4, heightMm: 3 },
      regionTabs: { 1: { count: 1, heightMm: 5 } },
    };
    const marks = artworkTabMarks(geo, options);
    expect(marks.filter((m) => m.region === 0)).toHaveLength(3);
    expect(marks.filter((m) => m.region === 1)).toHaveLength(1);
    // Each mark carries the bridge along the tool path: the tab length of 4 mm, centred on the
    // mark (the tool rises over 4 + 3 = 7 mm, its radius still cuts at each end).
    for (const m of marks) {
      const len = m.path
        .slice(1)
        .reduce((s, p, i) => s + Math.hypot(p[0] - m.path[i]![0], p[1] - m.path[i]![1]), 0);
      expect(len).toBeCloseTo(4, 1);
      const mid = m.path[Math.floor(m.path.length / 2)]!;
      expect(Math.hypot(mid[0] - m.x, mid[1] - m.y)).toBeLessThan(2.1);
    }
    const { paths } = artworkToolpaths(geo, { ...options, modes: [...options.modes] });
    const tabTops = paths.filter((p) => p.tabs).map((p) => [p.points[0]![0] > 30, p.tabTopDepthMm]);
    // Tab top = cut depth 9.5 − height (Estlcam): shape 0 at 6.5 mm, shape 1 at 4.5 mm.
    expect(tabTops).toContainEqual([false, 6.5]);
    expect(tabTops).toContainEqual([true, 4.5]);
    // No tabs at all: count 0 for one object.
    const none = artworkTabMarks(geo, { ...options, regionTabs: { 0: { count: 0 } } });
    expect(none.filter((m) => m.region === 0)).toHaveLength(0);
  });

  it('keeps placed tabs whatever the tab count says', () => {
    const options = {
      tool: flat3,
      depthMm: 1,
      depthPerPassMm: 3,
      stepoverPercent: 40,
      modes: ['part', 'part'],
      defaultMode: 'part',
      throughDepthMm: 9.5,
      stockThicknessMm: 9,
      tabs: { count: 0, widthMm: 4, heightMm: 3 },
      // Five placed tabs on shape 0 (more than any count), none on shape 1.
      tabPoints: {
        0: [
          [10, -1.5],
          [21.5, 10],
          [10, 21.5],
          [-1.5, 5],
          [-1.5, 15],
        ] as [number, number][],
      },
    } as const;
    const marks = artworkTabMarks(geo, options);
    expect(marks.filter((m) => m.region === 0)).toHaveLength(5);
    expect(marks.filter((m) => m.region === 1)).toHaveLength(0);
    const { paths, diagnostics } = artworkToolpaths(geo, {
      ...options,
      modes: [...options.modes],
      tabPoints: options.tabPoints,
    });
    expect(paths.filter((p) => p.tabs).map((p) => p.tabs!.length)).toEqual([5]);
    // Shape 1 has no tabs and comes loose; shape 0 is held.
    expect(diagnostics.filter((d) => d.code === 'LOOSE_PIECE').map((d) => d.region)).toEqual([1]);
  });
});
