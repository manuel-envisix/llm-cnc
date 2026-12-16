import { hasErrors, interpret } from '@envisix/gcode';
import { describe, expect, it } from 'vitest';
import {
  invertedTabs,
  artworkGeometry,
  artworkToolpaths,
  autoOvercutCorners,
  autoTabPoints,
  layoutGeometry,
  offsetOpenLine,
  overcutLoop,
  startLoopAt,
  type PocketStrategy,
} from './artwork.ts';
import { generateJob } from './generate.ts';
import { depthLevels, loopFrom, pathLength } from './offset.ts';
import type { MachiningSpecInput } from './spec.ts';

// Behaviour measured or traced in Estlcam (estlcam_rea/cut-motion.md, start-lead-and-tabs.md).

const square = (x: number, y: number, w: number) =>
  `<polygon points="${x},${y} ${x + w},${y} ${x + w},${y + w} ${x},${y + w}"/>`;
const flat3 = { type: 'flat-end-mill' as const, diameterMm: 3 };

const job = (
  operations: MachiningSpecInput['operations'],
  cutting: Partial<MachiningSpecInput['cutting']> = {},
): MachiningSpecInput => ({
  version: 1,
  name: 'parity',
  stock: {
    widthMm: 120,
    depthMm: 120,
    thicknessMm: 9,
    spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1 },
  },
  tool: flat3,
  cutting: {
    feedRateMmPerMin: 800,
    plungeRateMmPerMin: 300,
    depthPerPassMm: 3,
    safeZMm: 5,
    ...cutting,
  },
  operations,
});

describe('depth levels (Create_Z_Levels)', () => {
  it('adds a last pass only when the last full step is more than 0.01 mm short', () => {
    expect(depthLevels(3, 9.005)).toEqual([3, 6, 9.005]);
    expect(depthLevels(3, 9.02)).toEqual([3, 6, 9, 9.02]);
    expect(depthLevels(3, 9.5)).toEqual([3, 6, 9, 9.5]);
    expect(depthLevels(3, 2)).toEqual([2]);
  });
});

describe('start point (Anfahroptimierung)', () => {
  const loop: [number, number][] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ];

  it('starts on the segment nearest to the chosen point, also between two vertices', () => {
    const turned = startLoopAt(loop, [4, -2]);
    expect(turned[0]).toEqual([4, 0]);
    expect(turned[turned.length - 1]).toEqual([4, 0]);
    expect(pathLength(turned)).toBeCloseTo(40, 9);
  });

  it('keeps a vertex as the start when the point lies at it', () => {
    expect(loopFrom(loop, 10)[0]).toEqual([10, 0]);
  });

  it('starts a closed contour where the tool stands when no start is chosen', () => {
    const r = generateJob(
      job([
        {
          type: 'contour',
          shape: {
            kind: 'polyline',
            closed: true,
            points: [
              { xMm: 10, yMm: 30 },
              { xMm: 50, yMm: 10 },
              { xMm: 50, yMm: 50 },
            ],
          },
          depthMm: 1,
          side: 'on',
        },
      ]),
    );
    expect(r.ok).toBe(true);
    // X0 Y0 projected onto the edge from (10, 30) to (50, 10).
    expect(r.gcode.find((l) => l.startsWith('G0 X'))).toBe('G0 X14 Y28');
    expect(hasErrors(interpret(r.gcode))).toBe(false);
  });
});

describe('ramp by plunge angle (T_Eintauchstrecke)', () => {
  it('ramps 3 mm over 3 / tan(20°) = 8.24 mm', () => {
    const r = generateJob(
      job(
        [
          {
            type: 'contour',
            shape: { kind: 'rect', xMm: 20, yMm: 20, widthMm: 40, heightMm: 40 },
            depthMm: 3,
            side: 'on',
          },
        ],
        { rampAngleDeg: 20 },
      ),
    );
    expect(r.ok).toBe(true);
    const seg = interpret(r.gcode).segments.filter(
      (s) => s.kind === 'feed' && s.to.z < s.from.z && s.from.z <= 0 && s.to.z >= -3,
    );
    const ramp = seg.filter((s) => s.to.x !== s.from.x || s.to.y !== s.from.y);
    const xy = ramp.reduce((a, s) => a + Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y), 0);
    expect(xy).toBeCloseTo(3 / Math.tan((20 * Math.PI) / 180), 2);
  });
});

describe('holding tabs', () => {
  const geo = artworkGeometry(`<svg>${square(0, 0, 40)}</svg>`, 40);
  const part = (tabs: Record<string, unknown>, tabPoints = {}) =>
    generateJob(
      job([
        {
          type: 'engrave-artwork',
          svg: `<svg>${square(0, 0, 40)}</svg>`,
          widthMm: 40,
          depthMm: 1,
          regionModes: ['part'],
          tabs: { count: 2, widthMm: 6, heightMm: 3, ...tabs },
          tabPoints,
          overcutMm: 0.5,
        },
      ]),
    );

  it('measures the tab height from the bottom of the cut', () => {
    const r = part({});
    expect(r.ok).toBe(true);
    // Cut to 9.5 mm (0.5 mm into the spoilboard): a 3 mm tab tops at Z −6.5.
    expect(r.summary.tabs?.every((t) => t.topZ === -6.5)).toBe(true);
  });

  it('makes valid G-code with inverted tabs, cutting through only over the former tabs', () => {
    const plain = part({ heightMm: 50 });
    const r = generateJob(
      job([
        {
          type: 'engrave-artwork',
          svg: `<svg>${square(0, 0, 40)}</svg>`,
          widthMm: 40,
          depthMm: 1,
          regionModes: ['part'],
          tabs: { count: 2, widthMm: 6, heightMm: 50 },
          regionTabs: { '0': { inverted: true } },
          overcutMm: 0.5,
        },
      ]),
    );
    expect(r.ok).toBe(true);
    const cut = (g: string[]) =>
      interpret(g)
        .segments.filter((s) => s.kind === 'feed' && s.from.z <= -9 && s.to.z <= -9)
        .reduce((a, s) => a + Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y), 0);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
    // The last pass now runs only over the two former tab spans of 6 + 3 mm.
    expect(cut(r.gcode)).toBeGreaterThan(0);
    expect(cut(r.gcode)).toBeLessThan(cut(plain.gcode) / 4);
  });

  it("lifts to the stock top over a tab as high as the cut, Estlcam's Full", () => {
    const r = part({ heightMm: 50 });
    expect(r.ok).toBe(true);
    expect(r.summary.tabs?.every((t) => t.topZ === 0)).toBe(true);
    const seg = interpret(r.gcode).segments.filter((s) => s.kind === 'feed');
    // The deep passes climb back to the stock top over the tabs.
    expect(seg.filter((s) => s.to.z === 0 && s.from.z <= -9).length).toBeGreaterThan(0);
  });

  it('rounds tabs along a cosine up to the tab top', () => {
    const r = part({ round: true });
    expect(r.ok).toBe(true);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
    const seg = interpret(r.gcode).segments.filter((s) => s.kind === 'feed');
    // Passes at −9 and −9.5 rise over the tabs; the −6 mm pass lies above the tab top.
    const onTab = seg.filter((s) => s.to.z !== s.from.z && s.to.z < -6.1 && s.to.x !== s.from.x);
    expect(Math.max(...onTab.map((s) => s.to.z))).toBeCloseTo(-6.5, 2);
    // The rise is gradual: no feed move on the tab lifts more than 0.3 mm.
    const rising = seg.filter(
      (s) => s.to.z > s.from.z && (s.to.x !== s.from.x || s.to.y !== s.from.y),
    );
    expect(rising.length).toBeGreaterThan(20);
    expect(Math.max(...rising.map((s) => s.to.z - s.from.z))).toBeLessThan(0.3);
  });

  it('inverts the tabs: cuts only over the former tab spans (Estlcam Invert tabs)', () => {
    const run = (inverted: boolean) =>
      artworkToolpaths(geo, {
        tool: flat3,
        depthMm: 1,
        depthPerPassMm: 3,
        stepoverPercent: 40,
        modes: ['part'],
        defaultMode: 'part',
        throughDepthMm: 9.5,
        stockThicknessMm: 9,
        tabs: { count: 2, widthMm: 3, heightMm: 9 },
        regionTabs: { 0: { inverted } },
      }).paths.find((p) => p.tabs)!;
    const plain = run(false);
    const inv = run(true);
    const length = pathLength(plain.points);
    const sum = (t: [number, number][]) => t.reduce((n, [a, b]) => n + b - a, 0);
    // Two tabs of 3 mm with a 3 mm tool: the tool lifts over 6 mm each, and cuts there inverted.
    expect(sum(plain.tabs!)).toBeCloseTo(12, 6);
    expect(inv.tabs).toHaveLength(2);
    expect(sum(inv.tabs!)).toBeCloseTo(length - 12, 6);
    // Each inverted tab starts where a former tab ended.
    const ends = plain.tabs!.map(([, b]) => b % length).sort((a, b) => a - b);
    expect(inv.tabs!.map(([a]) => a)).toEqual(ends.map((e) => expect.closeTo(e, 6)));
  });

  it('invertedTabs leaves a loop without tabs alone and wraps past the start', () => {
    expect(invertedTabs([], 100)).toEqual([]);
    expect(
      invertedTabs(
        [
          [10, 20],
          [90, 105],
        ],
        100,
      ),
    ).toEqual([
      [5, 10],
      [20, 90],
    ]);
  });

  it('keeps a tab placed across the contour start instead of moving it', () => {
    const { paths } = artworkToolpaths(geo, {
      tool: flat3,
      depthMm: 1,
      depthPerPassMm: 3,
      stepoverPercent: 40,
      modes: ['part'],
      defaultMode: 'part',
      throughDepthMm: 9.5,
      stockThicknessMm: 9,
      tabs: { count: 0, widthMm: 6, heightMm: 3 },
      // On the outside contour, at its start.
      startPoints: { 0: [[20, -1.5]] },
      tabPoints: { 0: [[20, -1.5]] },
    });
    const outside = paths.find((p) => p.tabs)!;
    const length = pathLength(outside.points);
    expect(outside.tabs).toHaveLength(1);
    const [a, b] = outside.tabs![0]!;
    expect(b - a).toBeCloseTo(9, 6);
    expect(b).toBeGreaterThan(length);
    const mid = ((a + b) / 2) % length;
    expect(Math.min(mid, length - mid)).toBeCloseTo(0, 3);
  });

  it('places automatic tabs by target distance and count limits (Autoanbindung)', () => {
    const options = { tool: flat3, modes: ['part' as const], defaultMode: 'part' as const };
    // Outside contour: 4 × 40 + 2π × 1.5 = 169.4 mm; spacing max(50, 5 × 3) = 50 → 3.39 → 3.
    expect(
      autoTabPoints(geo, options, [0], { distanceMm: 50, minCount: 1, maxCount: 10 })[0],
    ).toHaveLength(3);
    // Short spacing: clamped to the maximum.
    expect(
      autoTabPoints(geo, options, [0], { distanceMm: 5, minCount: 1, maxCount: 6 })[0],
    ).toHaveLength(6);
    // Spacing is at least five tool diameters: 169.4 / 15 = 11.3 → 11.
    expect(
      autoTabPoints(geo, options, [0], { distanceMm: 1, minCount: 1, maxCount: 50 })[0],
    ).toHaveLength(11);
    // Shapes that are not cut through get none.
    expect(
      autoTabPoints(geo, { ...options, modes: ['pocket'] }, [0], {
        distanceMm: 50,
        minCount: 3,
        maxCount: 10,
      })[0],
    ).toBeUndefined();
  });
});

describe('machining order', () => {
  it('cuts the holes of all parts before any part is released', () => {
    const ring = (x: number) => `<path d="M${x},0 h30 v30 h-30 Z M${x + 10},10 v10 h10 v-10 Z"/>`;
    const r = generateJob(
      job([
        {
          type: 'engrave-artwork',
          svg: `<svg>${ring(0)}${ring(50)}</svg>`,
          widthMm: 80,
          depthMm: 1,
          regionModes: ['part', 'part'],
          tabs: { count: 2, widthMm: 4, heightMm: 3 },
        },
      ]),
    );
    expect(r.ok).toBe(true);
    const released = r.paths
      .map((p, i) => (p.cutSide === 'outside' ? i : -1))
      .filter((i) => i >= 0);
    const holes = r.paths.map((p, i) => (p.cutSide !== 'outside' ? i : -1)).filter((i) => i >= 0);
    expect(released).toHaveLength(2);
    expect(holes.length).toBeGreaterThan(2);
    expect(Math.max(...holes)).toBeLessThan(Math.min(...released));
  });
});

describe('finishing allowance (Schlichten)', () => {
  const geo = artworkGeometry(
    `<svg><path d="M0,0 h40 v40 h-40 Z M10,10 v20 h20 v-20 Z"/></svg>`,
    40,
  );
  const base = {
    tool: flat3,
    depthMm: 2,
    depthPerPassMm: 3,
    stepoverPercent: 40,
    defaultMode: 'part' as const,
    throughDepthMm: 9.5,
    stockThicknessMm: 9,
    tabs: { count: 2, widthMm: 6, heightMm: 3 },
  };
  /** Largest distance of the path from the square 0..40 (outside) or the hole 10..30. */
  const reach = (pts: [number, number][], lo: number, hi: number) =>
    Math.max(...pts.map(([x, y]) => Math.max(lo - x, x - hi, lo - y, y - hi)));

  it('roughs the wall at the allowance and finishes it at size, in one pass at full depth', () => {
    const { paths } = artworkToolpaths(geo, { ...base, modes: ['part'], finishMm: 0.3 });
    const outside = paths.filter((p) => p.cutSide === 'outside');
    const rough = outside.filter((p) => !p.finish);
    const finish = outside.filter((p) => p.finish);
    expect(rough).toHaveLength(1);
    expect(finish).toHaveLength(1);
    expect(reach(rough[0]!.points, 0, 40)).toBeCloseTo(1.8, 1);
    expect(reach(finish[0]!.points, 0, 40)).toBeCloseTo(1.5, 1);
    expect(finish[0]!.singlePass).toBe(true);
    expect(finish[0]!.depthMm).toBe(9.5);
    expect(finish[0]!.tabs?.length).toBe(2);
    expect(finish[0]!.stage).toBeGreaterThan(rough[0]!.stage);
    // The hole is milled out with the allowance left on its wall, then finished.
    const holeFinish = paths.filter((p) => p.finish && p.cutSide === 'inside');
    expect(holeFinish).toHaveLength(1);
    const inside = (pts: [number, number][]) =>
      Math.min(...pts.map(([x, y]) => Math.min(x - 10, 30 - x, y - 10, 30 - y)));
    expect(inside(holeFinish[0]!.points)).toBeCloseTo(1.5, 1);
    const holeRings = paths.filter((p) => p.clearArea);
    expect(Math.min(...holeRings.map((p) => inside(p.points)))).toBeCloseTo(1.8, 1);
  });

  it('adds no finishing pass without an allowance', () => {
    const { paths } = artworkToolpaths(geo, { ...base, modes: ['part'] });
    expect(paths.some((p) => p.finish)).toBe(false);
  });

  it('finishes pocket walls too and the job stays valid', () => {
    const r = generateJob(
      job([
        {
          type: 'engrave-artwork',
          svg: `<svg>${square(0, 0, 30)}</svg>`,
          widthMm: 30,
          depthMm: 2,
          regionModes: ['pocket'],
          finishMm: 0.25,
        },
      ]),
    );
    expect(r.ok).toBe(true);
    expect(r.paths.filter((p) => p.finish)).toHaveLength(1);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
  });
});

describe('ramped entry into pockets and tabbed contours', () => {
  const feeds = (r: ReturnType<typeof generateJob>) =>
    interpret(r.gcode).segments.filter((s) => s.kind === 'feed');
  /** Straight plunges into material not cut before (below the deepest Z so far). */
  const plungesIntoMaterial = (r: ReturnType<typeof generateJob>) => {
    let deepest = 0;
    let count = 0;
    for (const s of feeds(r)) {
      const vertical = s.to.x === s.from.x && s.to.y === s.from.y;
      if (vertical && s.to.z < deepest - 1e-6) count++;
      deepest = Math.min(deepest, s.to.z);
    }
    return count;
  };
  const pocket = (cutting: Partial<MachiningSpecInput['cutting']>, size = 30) =>
    generateJob(
      job(
        [
          {
            type: 'engrave-artwork',
            svg: `<svg>${square(0, 0, size)}</svg>`,
            widthMm: size,
            depthMm: 6,
            regionModes: ['pocket'],
          },
        ],
        cutting,
      ),
    );

  it('enters each depth of a pocket on a ramp instead of plunging', () => {
    expect(plungesIntoMaterial(pocket({}))).toBeGreaterThan(0);
    const r = pocket({ rampAngleDeg: 20 });
    expect(r.ok).toBe(true);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
    expect(plungesIntoMaterial(r)).toBe(0);
  });

  it('winds the ramp several times round a short centre ring (a helix)', () => {
    const r = pocket({ rampAngleDeg: 10 }, 6);
    expect(r.ok).toBe(true);
    const down = feeds(r).filter(
      (s) => s.to.z < s.from.z && (s.to.x !== s.from.x || s.to.y !== s.from.y),
    );
    const firstStep = down.filter((s) => s.to.z >= -3 - 1e-6);
    const xy = firstStep.reduce((a, s) => a + Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y), 0);
    expect(xy).toBeCloseTo(3 / Math.tan((10 * Math.PI) / 180), 1);
    expect(plungesIntoMaterial(r)).toBe(0);
  });

  it('ramps on contours with tabs, never into a tab', () => {
    const r = generateJob(
      job(
        [
          {
            type: 'engrave-artwork',
            svg: `<svg>${square(0, 0, 40)}</svg>`,
            widthMm: 40,
            depthMm: 1,
            regionModes: ['part'],
            tabs: { count: 3, widthMm: 6, heightMm: 3 },
          },
        ],
        { rampAngleDeg: 20 },
      ),
    );
    expect(r.ok).toBe(true);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
    expect(plungesIntoMaterial(r)).toBe(0);
    // Tab centres on the tool path: no cut there below the tab top (Z −6.5).
    const tabs = r.summary.tabs!;
    expect(tabs).toHaveLength(3);
    for (const t of tabs) {
      const below = feeds(r).filter(
        (s) => s.to.z < -6.5 - 1e-6 && Math.hypot(s.to.x - t.x, s.to.y - t.y) < 2,
      );
      expect(below).toEqual([]);
    }
  });
});

describe('islands (Insel)', () => {
  // Shape 0: a 40 mm square; shape 1: a 10 mm square in its middle, a separate shape.
  const geo = layoutGeometry(
    artworkGeometry(`<svg>${square(0, 0, 40)}</svg>`, 40),
    [
      {
        points: [
          [15, 15],
          [25, 15],
          [25, 25],
          [15, 25],
        ],
      },
    ],
    {},
  );
  const options = (modes: ('pocket' | 'island' | 'skip')[]) => ({
    tool: flat3,
    depthMm: 2,
    depthPerPassMm: 3,
    stepoverPercent: 40,
    modes,
    defaultMode: 'pocket' as const,
  });
  const crosses = (paths: { points: [number, number][] }[]) =>
    paths.some((p) => p.points.some(([x, y]) => x > 15 && x < 25 && y > 15 && y < 25));

  it('leaves an island standing inside the pocket around it', () => {
    expect(crosses(artworkToolpaths(geo, options(['pocket', 'skip'])).paths)).toBe(true);
    const { paths } = artworkToolpaths(geo, options(['pocket', 'island']));
    expect(paths.length).toBeGreaterThan(0);
    expect(crosses(paths)).toBe(false);
  });
});

describe('lead-in point (Anfahrpunkt)', () => {
  it('plunges at the lead-in point and cuts straight to the chosen start', () => {
    const op = (extra: Record<string, unknown>) =>
      generateJob(
        job([
          {
            type: 'engrave-artwork',
            svg: `<svg>${square(0, 0, 40)}</svg>`,
            widthMm: 40,
            depthMm: 1,
            regionModes: ['part'],
            tabs: { count: 0, widthMm: 6, heightMm: 3 },
            placement: { anchor: 'point', xMm: 60, yMm: 60 },
            ...extra,
          },
        ]),
      );
    // The square spans 40..80 in work coordinates; the outside contour runs 1.5 mm outside.
    const r = op({ startPoints: { '0': [[20, -1.5]] }, leadPoints: { '0': [[20, -6]] } });
    expect(r.ok).toBe(true);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
    const at = r.gcode.indexOf('G0 X60 Y34');
    expect(at).toBeGreaterThan(0);
    expect(r.gcode[at + 1]).toMatch(/^G1 Z-3 /);
    expect(r.gcode[at + 2]).toMatch(/^G1 X60 Y38.5 /);
    // Every pass comes in from the lead-in point.
    expect(r.gcode.filter((l) => l === 'G0 X60 Y34')).toHaveLength(4);
  });
});

describe('corner overcut (Freifräsen)', () => {
  const geo = artworkGeometry(`<svg>${square(0, 0, 40)}</svg>`, 40);
  const corners = geo.regions[0]!.loops[0]!;
  const cut = (overcuts: [number, number][], mode: 'cutout' | 'pocket' | 'part') =>
    artworkToolpaths(geo, {
      tool: flat3,
      depthMm: 2,
      depthPerPassMm: 3,
      stepoverPercent: 40,
      modes: [mode],
      defaultMode: mode,
      throughDepthMm: 9.5,
      stockThicknessMm: 9,
      tabs: { count: 0, widthMm: 6, heightMm: 3 },
      cornerOvercuts: { 0: overcuts },
    }).paths;
  const reach = (paths: { points: [number, number][] }[], c: [number, number]) =>
    Math.min(...paths.flatMap((p) => p.points.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1]))));

  it('runs the tool into a corner of a hole along the bisector until its edge touches it', () => {
    const c = corners[0]!;
    // Without an overcut the tool centre stays r·√2 = 2.12 mm from the corner.
    expect(reach(cut([], 'cutout'), c)).toBeCloseTo(1.5 * Math.SQRT2, 3);
    const paths = cut([c], 'cutout');
    expect(reach(paths, c)).toBeCloseTo(1.5, 6);
    // Only the clicked corner: the opposite one keeps its distance.
    expect(reach(paths, corners[2]!)).toBeCloseTo(1.5 * Math.SQRT2, 3);
  });

  it('cuts the wall pass of a pocket into the corner too', () => {
    const c = corners[1]!;
    expect(reach(cut([c], 'pocket'), c)).toBeLessThan(1.6);
  });

  it('reaches the G-code through the job spec', () => {
    const gcode = (cornerOvercuts: Record<string, [number, number][]>) =>
      generateJob(
        job([
          {
            type: 'engrave-artwork',
            svg: `<svg>${square(0, 0, 40)}</svg>`,
            widthMm: 40,
            depthMm: 1,
            regionModes: ['cutout'],
            tabs: { count: 0, widthMm: 6, heightMm: 3 },
            cornerOvercuts,
            overcutMm: 0.5,
          },
        ]),
      );
    const plain = gcode({});
    const cut = gcode({ 0: [corners[0]!, corners[2]!] });
    expect(cut.ok).toBe(true);
    // Two moves out and back per corner and pass.
    const passes = plain.gcode.filter((l) => /^G1 Z-/.test(l)).length;
    expect(cut.gcode.length - plain.gcode.length).toBe(4 * passes);
  });

  it('leaves outside corners alone', () => {
    // The corners of a part are outside corners: the tool passes them at the radius already.
    const sizes = (paths: { points: unknown[] }[]) => paths.map((p) => p.points.length);
    expect(sizes(cut([corners[0]!], 'part'))).toEqual(sizes(cut([], 'part')));
    expect(
      overcutLoop(
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
        [[-1, -1]],
        1.5,
      ),
    ).toHaveLength(5);
  });
});

describe('automatic corner overcuts (Automatic → Add corner overcuts)', () => {
  // Replayed in the lab: a square hole in a square part, 70° to 110°; the hole got all four
  // corners, the outer corners of the part none.
  const svg = `<svg>${square(0, 0, 100)}<polygon points="20,20 50,20 50,50 20,50"/></svg>`;
  const geo = artworkGeometry(svg, 100);
  const range = { minAngleDeg: 70, maxAngleDeg: 110 };

  it('takes the inside corners of holes and leaves the outside corners of parts', () => {
    const corners = autoOvercutCorners(geo, ['part'], 'part', [0], range)[0]!;
    expect(corners).toHaveLength(4);
    for (const [x, y] of corners) {
      // SVG y points down: the hole spans y 50 to 80 in drawing coordinates.
      expect([20, 50]).toContain(x);
      expect([50, 80]).toContain(y);
    }
  });

  it('takes the corners of a pocket or cut-out, and only within the angle range', () => {
    const square40 = artworkGeometry(`<svg>${square(0, 0, 40)}</svg>`, 40);
    expect(autoOvercutCorners(square40, ['pocket'], 'pocket', [0], range)[0]).toHaveLength(4);
    expect(autoOvercutCorners(square40, ['cutout'], 'cutout', [0], range)[0]).toHaveLength(4);
    expect(
      autoOvercutCorners(square40, ['pocket'], 'pocket', [0], {
        minAngleDeg: 100,
        maxAngleDeg: 170,
      })[0],
    ).toHaveLength(0);
    // Engravings and shapes that are not listed get none.
    expect(autoOvercutCorners(square40, ['outline'], 'outline', [0], range)[0]).toBeUndefined();
    expect(autoOvercutCorners(square40, ['pocket'], 'pocket', [], range)[0]).toBeUndefined();
  });

  it('takes the inside corner of an L-shaped part', () => {
    const l = artworkGeometry('<svg><polygon points="0,0 40,0 40,20 20,20 20,40 0,40"/></svg>', 40);
    expect(autoOvercutCorners(l, ['part'], 'part', [0], range)[0]).toEqual([[20, 20]]);
  });
});

describe('Peel pocketing (Estlcam Schälen)', () => {
  // Replayed in the lab: Peel clears the largest circle on a spiral, then works along the pocket
  // in arcs into the corners; the tool never cuts at full width.
  const run = (pocketing: 'peel' | 'parallel', w = 60, h = 40) =>
    artworkToolpaths(
      artworkGeometry(`<svg><rect x="0" y="0" width="${w}" height="${h}"/></svg>`, w),
      {
        tool: flat3,
        depthMm: 1,
        depthPerPassMm: 1,
        stepoverPercent: 40,
        modes: ['pocket'],
        defaultMode: 'pocket',
        regionPocketing: { 0: pocketing },
      },
    ).paths;

  /**
   * Widest cut along the paths from path `from` on: the angle of the tool's edge in material
   * before each step, as a radial width r (1 − cos φ); a slot gives the full diameter.
   */
  const widest = (
    paths: { points: [number, number][] }[],
    w: number,
    h: number,
    from = 0,
    inside = (_x: number, _y: number) => true,
  ) => {
    const c = 0.1;
    const nx = Math.round(w / c);
    const ny = Math.round(h / c);
    const left = new Uint8Array(nx * ny).map((_, i) =>
      inside(((i % nx) + 0.5) * c, (Math.floor(i / nx) + 0.5) * c) ? 1 : 0,
    );
    const r = 1.5;
    const cell = (x: number, y: number) => {
      const i = Math.floor(x / c);
      const j = Math.floor(y / c);
      return i < 0 || j < 0 || i >= nx || j >= ny ? 0 : left[j * nx + i]!;
    };
    let worst = 0;
    for (const [index, { points }] of paths.entries()) {
      for (let k = 1; k < points.length; k++) {
        const [ax, ay] = points[k - 1]!;
        const [bx, by] = points[k]!;
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / c));
        for (let s = 1; s <= n; s++) {
          const x = ax + ((bx - ax) * s) / n;
          const y = ay + ((by - ay) * s) / n;
          if (index >= from) {
            let on = 0;
            for (let q = 0; q < 120; q++) {
              const t = (q * Math.PI) / 60;
              if (cell(x + (r - c) * Math.cos(t), y + (r - c) * Math.sin(t))) on++;
            }
            const phi = (on * Math.PI) / 120;
            worst = Math.max(worst, phi >= Math.PI ? 2 * r : r * (1 - Math.cos(phi)));
          }
          for (
            let j = Math.max(0, Math.floor((y - r) / c));
            j <= Math.min(ny - 1, (y + r) / c);
            j++
          )
            for (
              let i = Math.max(0, Math.floor((x - r) / c));
              i <= Math.min(nx - 1, (x + r) / c);
              i++
            ) {
              const px = (i + 0.5) * c;
              const py = (j + 0.5) * c;
              if ((px - x) ** 2 + (py - y) ** 2 <= r * r) left[j * nx + i] = 0;
            }
        }
      }
    }
    let rest = 0;
    left.forEach((v, i) => {
      const x = ((i % nx) + 0.5) * c;
      const y = (Math.floor(i / nx) + 0.5) * c;
      // The corners a round tool cannot reach do not count.
      const corner = [x, w - x].some((u) => u < r) && [y, h - y].some((u) => u < r);
      if (v && !corner) rest++;
    });
    return { worst, rest: (rest * c * c) / (w * h) };
  };

  it('enters on a ring, then cuts open arcs, then runs along the wall', () => {
    const paths = run('peel');
    expect(paths[0]!.closed).toBe(true);
    expect(paths[0]!.entryRamp).toBe(true);
    expect(paths[paths.length - 1]!.closed).toBe(true);
    const open = paths.filter((p) => !p.closed);
    expect(open.length).toBeGreaterThan(0);
    for (const p of open)
      for (const [x, y] of p.points) {
        expect(x).toBeGreaterThan(1.4);
        expect(x).toBeLessThan(58.6);
        expect(y).toBeGreaterThan(1.4);
        expect(y).toBeLessThan(38.6);
      }
  });

  it('never cuts much wider than the stepover and leaves nothing standing', () => {
    // The ring is the entry (a helix), so the measure starts after it.
    const peel = run('peel');
    const after = widest(peel, 60, 40, 1);
    expect(after.rest).toBeLessThan(0.002);
    expect(after.worst).toBeLessThan(1.2 * 1.25);
    // Parallel rings cut at full width somewhere (Estlcam says so too).
    const parallel = widest(run('parallel'), 60, 40);
    expect(parallel.worst).toBe(3);
  });

  it('follows an L into both legs and around an island', () => {
    const shapes: [string, number, (x: number, y: number) => boolean][] = [
      [
        '<svg><polygon points="0,0 50,0 50,20 20,20 20,50 0,50"/></svg>',
        50,
        // The drawing turns SVG y (down) into y up.
        (x, y) => x < 20 || y > 30,
      ],
      [
        '<svg><path d="M0 0 H50 V40 H0 Z M20 15 H30 V25 H20 Z" fill-rule="evenodd"/></svg>',
        40,
        (x, y) => !(x > 20 && x < 30 && y > 15 && y < 25),
      ],
    ];
    for (const [svg, h, inside] of shapes) {
      const paths = artworkToolpaths(artworkGeometry(svg, 50), {
        tool: flat3,
        depthMm: 1,
        depthPerPassMm: 1,
        stepoverPercent: 40,
        modes: ['pocket'],
        defaultMode: 'pocket',
        regionPocketing: { 0: 'peel' },
      }).paths;
      expect(paths[0]!.entryRamp).toBe(true);
      const m = widest(paths, 50, h, 1, inside);
      expect(m.worst).toBeLessThan(1.2 * 1.25);
      expect(m.rest).toBeLessThan(0.003);
    }
  });

  it('Peel from inside starts at the island and from outside at the outline, one stepover wide', () => {
    const cut = (svg: string, strategy: PocketStrategy) =>
      artworkToolpaths(artworkGeometry(svg, 40), {
        tool: flat3,
        depthMm: 1,
        depthPerPassMm: 1,
        stepoverPercent: 40,
        modes: ['pocket'],
        defaultMode: 'pocket',
        regionPocketing: { 0: strategy },
      });
    const ring =
      '<svg><path d="M0 0 H40 V40 H0 Z M15 15 H25 V25 H15 Z" fill-rule="evenodd"/></svg>';
    const inside = cut(ring, 'peel-inside').paths;
    // The first ring runs inside the island, where there is no material.
    const [x0, y0] = inside[0]!.points[0]!;
    expect(x0 > 14 && x0 < 26 && y0 > 14 && y0 < 26).toBe(true);
    const air = (x: number, y: number) => !(x > 15 && x < 25 && y > 15 && y < 25);
    // The first ring runs round the corners of the island, where the material wraps round the
    // tool; from the second ring on the cut is one stepover. The wall pass at the end meets what
    // the rings left in the corners, a little more.
    const mi = widest(inside, 40, 40, 1, air);
    expect(mi.worst).toBeLessThan(1.2 * 1.4);
    expect(mi.rest).toBeLessThan(0.003);
    expect(widest(inside, 40, 40, 0, air).worst).toBeLessThan(3);

    const outside = cut(`<svg>${square(0, 0, 40)}</svg>`, 'peel-outside').paths;
    // It starts outside the outline and works inwards.
    const [x1, y1] = outside[0]!.points[0]!;
    expect(x1 < 1.5 || x1 > 38.5 || y1 < 1.5 || y1 > 38.5).toBe(true);
    const mo = widest(outside, 40, 40, 0);
    expect(mo.worst).toBeLessThan(1.2 * 1.4);
    expect(mo.rest).toBeLessThan(0.003);
    // The tool stays a radius off the island walls when it peels from outside.
    const fromIsland = ([x, y]: [number, number]) =>
      Math.hypot(Math.max(15 - x, 0, x - 25), Math.max(15 - y, 0, y - 25));
    for (const p of cut(ring, 'peel-outside').paths)
      for (const q of p.points) expect(fromIsland(q)).toBeGreaterThan(1.4);
  });

  it('Peel from inside without an island warns and clears with Parallel', () => {
    const r = artworkToolpaths(artworkGeometry(`<svg>${square(0, 0, 40)}</svg>`, 40), {
      tool: flat3,
      depthMm: 1,
      depthPerPassMm: 1,
      stepoverPercent: 40,
      modes: ['pocket'],
      defaultMode: 'pocket',
      regionPocketing: { 0: 'peel-inside' },
    });
    expect(r.diagnostics.map((d) => d.code)).toContain('PEEL_NEEDS_HOLE');
    expect(r.paths.every((p) => p.closed)).toBe(true);
  });

  it('gives valid G-code that stays inside the pocket', () => {
    const r = generateJob(
      job([
        {
          type: 'engrave-artwork',
          svg: `<svg>${square(0, 0, 40)}</svg>`,
          widthMm: 40,
          depthMm: 2,
          regionModes: ['pocket'],
          regionPocketing: { '0': 'peel' },
        },
      ]),
    );
    expect(r.ok).toBe(true);
    const run = interpret(r.gcode);
    expect(hasErrors(run)).toBe(false);
    const cuts = run.segments.filter((g) => g.kind === 'feed' && g.to.z < 0);
    const xs = cuts.map((g) => g.to.x);
    const ys = cuts.map((g) => g.to.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(37, 0);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(37, 0);
  });
});

describe('Carve depth (Estlcam)', () => {
  it('carves no deeper than the cone of the bit and clears the floor there', () => {
    // Replayed: a 3 mm 90° bit on a 20 × 8 mm carve cuts 1.5 mm deep; the inside gets a floor.
    const paths = artworkToolpaths(
      artworkGeometry('<svg><rect x="0" y="0" width="20" height="8"/></svg>', 20),
      {
        tool: { type: 'v-bit', diameterMm: 3, angleDeg: 90 },
        depthMm: 10,
        depthPerPassMm: 10,
        stepoverPercent: 40,
        modes: ['vcarve'],
        defaultMode: 'vcarve',
      },
    ).paths;
    const deepest = Math.max(...paths.map((p) => p.depthMm));
    expect(deepest).toBeCloseTo(1.5, 2);
    // As in Estlcam's preview: the floor first in Linear lines along the longer side, then once
    // round its wall, then the V in rings.
    const floor = paths.filter((p) => Math.abs(p.depthMm - 1.5) < 1e-6);
    expect(paths[0]!.closed).toBe(false);
    expect(paths[0]!.depthMm).toBeCloseTo(1.5, 6);
    const line = paths[0]!.points;
    expect(Math.abs(line[1]![1] - line[0]![1])).toBeLessThan(1e-6);
    expect(floor.some((p) => p.closed)).toBe(true);
    expect(paths[paths.length - 1]!.closed).toBe(true);
  });
});

describe('Halfpipe (Estlcam)', () => {
  // Replayed in the lab: a 60 × 12 pocket gets a half round floor along its length, as deep as
  // half its width; the program has a roughing and a finishing step.
  const cut = (type: 'flat-end-mill' | 'ball-end-mill') =>
    artworkToolpaths(artworkGeometry('<svg><rect x="0" y="0" width="60" height="12"/></svg>', 60), {
      tool: { type, diameterMm: 3 },
      depthMm: 2,
      depthPerPassMm: 1,
      stepoverPercent: 40,
      modes: ['pocket'],
      defaultMode: 'pocket',
      regionPocketing: { 0: 'halfpipe' },
    }).paths;

  it('cuts a half round as deep as half the width, never below it', () => {
    for (const type of ['flat-end-mill', 'ball-end-mill'] as const) {
      const paths = cut(type);
      const deepest = Math.max(...paths.map((p) => p.depthMm));
      expect(deepest).toBeLessThanOrEqual(6 + 1e-6);
      expect(deepest).toBeGreaterThan(5.5);
      // Under every tool position the round lies at or below the tool.
      const round = (y: number) => {
        const c = Math.abs(y - 6);
        return c >= 6 ? 0 : Math.sqrt(36 - c * c);
      };
      for (const p of paths)
        for (const [, y] of p.points) {
          for (let dy = -1.5; dy <= 1.5; dy += 0.1) {
            // Height of the tool's bottom over its centre: flat, or the ball.
            const lift = type === 'ball-end-mill' ? 1.5 - Math.sqrt(2.25 - dy * dy) : 0;
            expect(p.depthMm - lift).toBeLessThanOrEqual(round(y + dy) + 0.05);
          }
        }
    }
  });

  it('roughs in depth passes, then finishes in rings that follow the round', () => {
    const paths = cut('ball-end-mill');
    expect(paths.some((p) => p.entryRamp)).toBe(true);
    const depths = [...new Set(paths.map((p) => p.depthMm.toFixed(2)))];
    expect(depths.length).toBeGreaterThan(10);
  });
});

describe('Linear pocketing (Estlcam Ausräumstrategie Linear)', () => {
  // Replayed in the lab: Linear is Estlcam's default; the pocket shows lines across it and the
  // path along the wall.
  const pocket = (svg: string, width: number, pocketing: PocketStrategy) =>
    artworkToolpaths(artworkGeometry(svg, width), {
      tool: flat3,
      depthMm: 2,
      depthPerPassMm: 1,
      stepoverPercent: 40,
      modes: ['pocket'],
      defaultMode: 'pocket',
      regionPocketing: { 0: pocketing },
    }).paths;

  it('clears a square in one zigzag line per depth, then runs along the wall', () => {
    const paths = pocket(`<svg>${square(0, 0, 40)}</svg>`, 40, 'linear');
    const open = paths.filter((p) => !p.closed);
    const walls = paths.filter((p) => p.closed);
    expect(open).toHaveLength(2);
    expect(walls).toHaveLength(2);
    // The tool centre stays a radius from the edge; rows at most 40 % of 3 mm apart.
    const line = open[0]!.points;
    for (const [x, y] of line) {
      expect(x).toBeGreaterThan(1.4);
      expect(x).toBeLessThan(38.6);
      expect(y).toBeGreaterThan(1.4);
      expect(y).toBeLessThan(38.6);
    }
    const rows = [...new Set(line.map(([, y]) => y.toFixed(3)))].map(Number);
    expect(rows.length).toBeGreaterThanOrEqual(Math.ceil(37 / 1.2) - 1);
    for (let i = 1; i < rows.length; i++) expect(rows[i]! - rows[i - 1]!).toBeLessThanOrEqual(1.2);
    // Each depth: the lines first, then the wall.
    expect(paths.map((p) => p.closed)).toEqual([false, true, false, true]);
  });

  /** Directions of the long moves of the first line (unit vectors, x ≥ 0). */
  const directions = (svg: string, width: number, pocketing: PocketStrategy) => {
    const line = pocket(svg, width, pocketing).find((p) => !p.closed)!.points;
    const out = new Set<string>();
    for (let i = 1; i < line.length; i++) {
      let dx = line[i]![0] - line[i - 1]![0];
      let dy = line[i]![1] - line[i - 1]![1];
      const len = Math.hypot(dx, dy);
      if (len < 5) continue;
      if (dx < -1e-9 || (Math.abs(dx) < 1e-9 && dy < 0)) [dx, dy] = [-dx, -dy];
      out.add(`${(dx / len).toFixed(2)},${(dy / len).toFixed(2)}`);
    }
    return [...out];
  };

  it('runs plain Linear along the longer side (replayed with a tall rectangle)', () => {
    const tall = '<svg><rect x="0" y="0" width="30" height="60"/></svg>';
    const wide = '<svg><rect x="0" y="0" width="60" height="30"/></svg>';
    expect(directions(tall, 30, 'linear')).toEqual(['0.00,1.00']);
    expect(directions(wide, 60, 'linear')).toEqual(['1.00,0.00']);
  });

  it('runs at the angle chosen, counted clockwise as in Estlcam', () => {
    const tall = '<svg><rect x="0" y="0" width="30" height="60"/></svg>';
    expect(directions(tall, 30, 'linear-0')).toEqual(['1.00,0.00']);
    expect(directions(tall, 30, 'linear-90')).toEqual(['0.00,1.00']);
    // 45° falls to the right, −45° rises (lab screenshots).
    expect(directions(tall, 30, 'linear-45')).toEqual(['0.71,-0.71']);
    expect(directions(tall, 30, 'linear-m45')).toEqual(['0.71,0.71']);
    // The lines stay a tool radius inside the pocket.
    for (const p of pocket(tall, 30, 'linear-45').filter((q) => !q.closed))
      for (const [x, y] of p.points) {
        expect(x).toBeGreaterThan(1.4);
        expect(x).toBeLessThan(28.6);
        expect(y).toBeGreaterThan(1.4);
        expect(y).toBeLessThan(58.6);
      }
  });

  it('starts a new line where the straight move would cut the wall', () => {
    // A U: the two prongs are cleared apart, the bridge row joins only one of them.
    const u = '<svg><polygon points="0,0 30,0 30,30 20,30 20,10 10,10 10,30 0,30"/></svg>';
    const open = pocket(u, 30, 'linear').filter((p) => !p.closed && p.depthMm === 1);
    expect(open.length).toBeGreaterThanOrEqual(2);
  });

  it('gives valid G-code that stays inside the pocket', () => {
    const r = generateJob(
      job([
        {
          type: 'engrave-artwork',
          svg: `<svg>${square(0, 0, 40)}</svg>`,
          widthMm: 40,
          depthMm: 2,
          regionModes: ['pocket'],
          regionPocketing: { '0': 'linear' },
        },
      ]),
    );
    expect(r.ok).toBe(true);
    const run = interpret(r.gcode);
    expect(hasErrors(run)).toBe(false);
    const cuts = run.segments.filter((g) => g.kind === 'feed' && g.to.z < 0);
    expect(cuts.length).toBeGreaterThan(20);
    // The tool centre spans the pocket less the tool: 40 − 3 = 37 mm each way.
    const xs = cuts.map((g) => g.to.x);
    const ys = cuts.map((g) => g.to.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(37, 0);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(37, 0);
  });

  it('keeps the offset rings with Parallel', () => {
    const paths = pocket(`<svg>${square(0, 0, 40)}</svg>`, 40, 'parallel');
    expect(paths.every((p) => p.closed)).toBe(true);
  });
});

describe('start point of an open engraving (Startpunkt)', () => {
  const run = (lineStarts: Record<string, [number, number]>) => {
    const r = generateJob(
      job(
        [
          {
            type: 'engrave-artwork',
            svg: '<svg><line x1="0" y1="0" x2="30" y2="0"/></svg>',
            widthMm: 30,
            depthMm: 3,
            lineStarts,
          },
        ],
        { depthPerPassMm: 1 },
      ),
    );
    expect(r.ok).toBe(true);
    const cuts = interpret(r.gcode).segments.filter(
      (s) => s.kind === 'feed' && s.to.z < 0 && Math.abs(s.to.x - s.from.x) > 1,
    );
    return cuts.map((s) => Math.sign(s.to.x - s.from.x));
  };

  it('alternates the passes without a start point', () => {
    expect(run({})).toEqual([1, -1, 1]);
  });

  it('cuts every pass from the chosen end, back to it in the air', () => {
    // The point lies next to the right end of the line (drawing x 30).
    expect(run({ 0: [29, 0] })).toEqual([-1, -1, -1]);
    expect(run({ 0: [1, 0] })).toEqual([1, 1, 1]);
  });
});

describe('engraving right or left of the line (Gravur rechts, links)', () => {
  // Replayed in Estlcam: the band of a line drawn upwards lies right of it (+X) with "right",
  // left of it with "left", its edge on the line. A counter-clockwise rectangle is cut outside
  // with rounded corners with "right" and inside with "left"; a clockwise one the other way.
  const opts = {
    tool: flat3,
    depthMm: 1,
    depthPerPassMm: 3,
    stepoverPercent: 40,
    modes: ['outline' as const],
    defaultMode: 'outline' as const,
  };
  const up: [number, number][] = [
    [10, 30],
    [10, 50],
  ];
  const ccw: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 20],
    [0, 20],
    [0, 0],
  ];
  const geo = (lines: [number, number][][], loops: [number, number][][] = []) => ({
    regions: loops.map((l, index) => ({
      index,
      loops: [l],
      minX: 0,
      minY: 0,
      maxX: 40,
      maxY: 20,
      areaMm2: 800,
      layer: null,
      insideDepth: 0,
      insideOtherLayer: false,
    })),
    lines,
    widthMm: 40,
    heightMm: 50,
  });

  it('moves an open line by the tool radius to the chosen side', () => {
    const xs = (side?: 'left' | 'right') =>
      artworkToolpaths(geo([up]), {
        ...opts,
        ...(side ? { lineSides: { 0: side } } : {}),
      }).paths[0]!.points.map((p) => p[0]);
    expect(xs()).toEqual([10, 10]);
    expect(xs('right')).toEqual([11.5, 11.5]);
    expect(xs('left')).toEqual([8.5, 8.5]);
  });

  it('meets inside corners and rounds outside corners of an open line', () => {
    // Right, then up: a left turn. Right of it is the outside.
    const bend: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
    ];
    const inside = offsetOpenLine(bend, 1);
    expect(inside).toEqual([
      [0, 1],
      [9, 1],
      [9, 10],
    ]);
    const outside = offsetOpenLine(bend, -1);
    expect(outside.length).toBeGreaterThan(4);
    for (const p of outside.slice(1, -1)) {
      expect(Math.hypot(p[0] - 10, p[1] - 0)).toBeCloseTo(1, 6);
    }
  });

  it('cuts a counter-clockwise contour outside with right and inside with left', () => {
    const box = (side: 'left' | 'right') => {
      const pts = artworkToolpaths(geo([], [ccw]), { ...opts, regionSide: { 0: side } }).paths[0]!
        .points;
      const xs = pts.map((p) => p[0]);
      return [Math.min(...xs), Math.max(...xs)];
    };
    expect(box('left')[0]).toBeCloseTo(1.5, 3);
    expect(box('left')[1]).toBeCloseTo(38.5, 3);
    expect(box('right')[0]).toBeCloseTo(-1.5, 3);
    expect(box('right')[1]).toBeCloseTo(41.5, 3);
  });

  it('cuts a clockwise contour inside with right', () => {
    const cw = [...ccw].reverse();
    const xs = artworkToolpaths(geo([], [cw]), {
      ...opts,
      regionSide: { 0: 'right' },
    }).paths[0]!.points.map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(1.5, 3);
  });

  it('keeps the drawn direction on the moved contour', () => {
    const area = (pts: readonly (readonly [number, number])[]) =>
      pts.reduce((a, p, i) => {
        const q = pts[(i + 1) % pts.length]!;
        return a + p[0] * q[1] - q[0] * p[1];
      }, 0);
    const cw = [...ccw].reverse();
    for (const side of ['left', 'right'] as const) {
      const moved = artworkToolpaths(geo([], [cw]), { ...opts, regionSide: { 0: side } }).paths[0]!;
      expect(area(moved.points)).toBeLessThan(0);
    }
  });
});

describe('chamfer (Estlcam Fase)', () => {
  // Replayed in Estlcam: a chamfer width on a part shows a grey band inside its edge; with a flat
  // end mill as chamfer tool the program warns that the object has a chamfer but no suitable tool.
  const rect: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 20],
    [0, 20],
    [0, 0],
  ];
  const geo = {
    regions: [
      {
        index: 0,
        loops: [rect],
        minX: 0,
        minY: 0,
        maxX: 40,
        maxY: 20,
        areaMm2: 800,
        layer: null,
        insideDepth: 0,
        insideOtherLayer: false,
      },
    ],
    lines: [],
    widthMm: 40,
    heightMm: 20,
  };
  const run = (mode: 'part' | 'pocket' | 'outline', tool: MachiningSpecInput['tool'], width = 1) =>
    artworkToolpaths(geo, {
      tool: tool as never,
      depthMm: 5,
      depthPerPassMm: 5,
      stepoverPercent: 40,
      modes: [mode],
      defaultMode: mode,
      stockThicknessMm: 9,
      throughDepthMm: 9.5,
      regionChamferMm: { 0: width },
      chamferOnly: [0],
    });
  const v90 = { type: 'v-bit' as const, diameterMm: 6, angleDeg: 90 };

  it('runs a 90° V-bit on the edge, as deep as the chamfer is wide', () => {
    const { paths, diagnostics } = run('part', v90);
    expect(diagnostics).toEqual([]);
    expect(paths).toHaveLength(1);
    expect(paths[0]!.depthMm).toBeCloseTo(1, 6);
    const xs = paths[0]!.points.map((p) => p[0]);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 40]);
  });

  it('goes deeper with a pointier bit: 60° needs 1.73 mm for 1 mm', () => {
    const { paths } = run('part', { ...v90, angleDeg: 60 });
    expect(paths[0]!.depthMm).toBeCloseTo(Math.sqrt(3), 3);
  });

  it('keeps a flat tip in the waste: outside a part, inside a pocket', () => {
    const tipped = { ...v90, tipDiameterMm: 0.4 };
    const xs = (mode: 'part' | 'pocket') => run(mode, tipped).paths[0]!.points.map((p) => p[0]);
    expect(Math.min(...xs('part'))).toBeCloseTo(-0.2, 2);
    expect(Math.min(...xs('pocket'))).toBeCloseTo(0.2, 2);
  });

  it('refuses a chamfer tool that is not a V-bit', () => {
    const { paths, diagnostics } = run('part', { type: 'flat-end-mill', diameterMm: 3 });
    expect(paths).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toEqual(['CHAMFER_NEEDS_VBIT']);
  });

  it('warns when the stock is thinner than the chamfer depth or the bit too narrow', () => {
    expect(run('part', v90, 10).diagnostics.map((d) => d.code)).toEqual([
      'CHAMFER_TOO_DEEP',
      'CHAMFER_INCOMPLETE',
    ]);
  });

  it('does not chamfer engravings', () => {
    expect(run('outline', v90).diagnostics.map((d) => d.code)).toEqual(['CHAMFER_NOT_POSSIBLE']);
  });
});

describe('finishing tool of its own (Estlcam: Tool next to Schlichten)', () => {
  const geo = artworkGeometry(`<svg>${square(0, 0, 40)}</svg>`, 40);
  const cut = (tool: { type: 'flat-end-mill'; diameterMm: number }, extra: object) =>
    artworkToolpaths(geo, {
      tool,
      depthMm: 1,
      depthPerPassMm: 3,
      stepoverPercent: 40,
      modes: ['part'],
      defaultMode: 'part',
      throughDepthMm: 9.5,
      stockThicknessMm: 9,
      tabs: { count: 0, widthMm: 6, heightMm: 3 },
      finishMm: 0.5,
      ...extra,
    }).paths;

  it('roughs with the object tool and leaves the finishing pass to the other tool', () => {
    const all = cut({ type: 'flat-end-mill', diameterMm: 6 }, {});
    expect(all.some((p) => p.finish)).toBe(true);
    const rough = cut({ type: 'flat-end-mill', diameterMm: 6 }, { finishElsewhere: [0] });
    expect(rough.length).toBeGreaterThan(0);
    expect(rough.some((p) => p.finish)).toBe(false);
  });

  it('the finishing tool cuts only the wall at size, with its own radius', () => {
    const finish = cut({ type: 'flat-end-mill', diameterMm: 3 }, { finishOnly: [0] });
    expect(finish.length).toBeGreaterThan(0);
    expect(finish.every((p) => p.finish)).toBe(true);
    const xs = finish.flatMap((p) => p.points.map((q) => q[0]));
    expect(Math.min(...xs)).toBeCloseTo(-1.5, 1);
  });
});

describe('pocketing tool (Estlcam Räumwerkzeug)', () => {
  // Estlcam: a big pocketing tool clears first, then the object tool cuts what it could not reach.
  const geo = artworkGeometry(`<svg>${square(0, 0, 40)}</svg>`, 40);
  const length = (paths: { points: [number, number][] }[]) =>
    paths.reduce((a, p) => a + pathLength(p.points as [number, number][]), 0);
  const cut = (strategy: 'linear' | 'parallel', extra: object = {}) =>
    artworkToolpaths(geo, {
      tool: flat3,
      depthMm: 2,
      depthPerPassMm: 3,
      stepoverPercent: 40,
      modes: ['pocket'],
      defaultMode: 'pocket',
      regionPocketing: { 0: strategy },
      ...extra,
    }).paths;

  for (const strategy of ['linear', 'parallel'] as const) {
    it(`${strategy}: cuts much less after a 12 mm pocketing tool, but still the corners`, () => {
      const all = length(cut(strategy));
      const rest = cut(strategy, { restAfterMm: { 0: 12 } });
      expect(length(rest)).toBeGreaterThan(0);
      expect(length(rest)).toBeLessThan(all * 0.6);
      // The corner the 12 mm tool cannot reach: the 3 mm tool still goes there.
      const near = rest.some((p) => p.points.some(([x, y]) => x < 2 && y < 2));
      expect(near).toBe(true);
    });
  }

  it('the pocketing tool leaves the finishing pass to the object tool', () => {
    const big = { type: 'flat-end-mill' as const, diameterMm: 12 };
    const run = (extra: object) =>
      artworkToolpaths(geo, {
        tool: big,
        depthMm: 2,
        depthPerPassMm: 3,
        stepoverPercent: 40,
        modes: ['pocket'],
        defaultMode: 'pocket',
        finishMm: 0.5,
        ...extra,
      }).paths;
    expect(run({}).some((p) => p.finish)).toBe(true);
    expect(run({ pocketOnly: [0] }).some((p) => p.finish)).toBe(false);
  });
});

describe('thread (Estlcam Gewinde)', () => {
  // A 5 mm tap hole for M6 × 1, with a 3 mm thread mill.
  const hole = '<svg><circle cx="10" cy="10" r="2.5"/></svg>';
  const m6 = { type: 'thread-mill' as const, diameterMm: 3, pitchMm: 1, threadDiameterMm: 6 };
  const cut = (tool: MachiningSpecInput['tool'], mode: 'thread' | 'drill' = 'thread') =>
    generateJob({
      ...job([{ type: 'engrave-artwork', svg: hole, widthMm: 5, depthMm: 3, regionModes: [mode] }]),
      tool,
    });

  it('goes down in the tap hole, out to the thread radius and up one pitch per turn', () => {
    const r = cut(m6);
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
    const arcs = r.gcode.filter((l) => l.startsWith('G3'));
    // 3 mm deep at 1 mm pitch: three turns from Z−3 up to Z0, radius (6 − 3) / 2 = 1.5.
    expect(arcs).toHaveLength(3);
    expect(arcs.map((l) => Number(/Z(-?[\d.]+)/.exec(l)![1]))).toEqual([-2, -1, 0]);
    expect(arcs.every((l) => l.includes('I-1.5 J0'))).toBe(true);
    const down = r.gcode.findIndex((l) => l === 'G1 Z-3 F300');
    expect(down).toBeGreaterThan(-1);
    expect(r.gcode[down + 1]).toMatch(/^G1 X\S+ Y\S+ F800$/);
  });

  it('needs a thread mill, and a thread mill cuts nothing else', () => {
    expect(cut(flat3).diagnostics.map((d) => d.code)).toContain('THREAD_NEEDS_THREAD_MILL');
    expect(cut(m6, 'drill').diagnostics.map((d) => d.code)).toContain('THREAD_MILL_ONLY_THREADS');
  });

  it('refuses a tap hole the thread mill does not fit into', () => {
    const r = cut({ ...m6, diameterMm: 5.5, threadDiameterMm: 8 });
    expect(r.diagnostics.map((d) => d.code)).toContain('THREAD_HOLE_TOO_SMALL');
  });

  // Estlcam's other three thread buttons: inside left, outside right, outside left.
  const variant = (kind: 'inside-left' | 'outside-right' | 'outside-left', svg = hole) => {
    const r = generateJob({
      ...job([
        {
          type: 'engrave-artwork',
          svg,
          widthMm: svg === hole ? 5 : 6,
          depthMm: 3,
          regionModes: ['thread'],
          regionThread: { '0': kind },
        },
      ]),
      tool: m6,
    });
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
    const arcs = r.gcode.filter((l) => /^G[23] /.test(l));
    return { arcs, z: arcs.map((l) => Number(/Z(-?[\d.]+)/.exec(l)![1])), gcode: r.gcode };
  };
  const stud = '<svg><circle cx="10" cy="10" r="3"/></svg>';

  it('inside left-hand: the same arcs, falling from the top to the depth', () => {
    const { arcs, z } = variant('inside-left');
    expect(arcs.every((l) => l.startsWith('G3'))).toBe(true);
    expect(z).toEqual([-1, -2, -3]);
  });

  it('outside: clockwise round the stud down to its core, right-hand falling, left-hand rising', () => {
    const right = variant('outside-right', stud);
    expect(right.arcs.every((l) => l.startsWith('G2'))).toBe(true);
    expect(right.z).toEqual([-1, -2, -3]);
    // Core 6 − 1.22687 = 4.773 mm: the tool centre runs 4.773 / 2 + 1.5 = 3.887 mm out.
    expect(right.arcs[0]).toContain('I-3.887 J0');
    const left = variant('outside-left', stud);
    expect(left.arcs.every((l) => l.startsWith('G2'))).toBe(true);
    expect(left.z).toEqual([-2, -1, 0]);
  });
});
