import { describe, expect, it } from 'vitest';
import { artworkGeometry, artworkToolpaths, layoutGeometry, textStrokes } from './artwork.ts';
import { generateJob } from './generate.ts';
import type { MachiningSpecInput } from './spec.ts';

// The Estlcam beginner tutorial (Tic Tac Toe) as small fixtures: a box outline with a big inner
// hole and a small round-ish hole, and a square pocket.
const rect = (x: number, y: number, w: number, h: number) =>
  `<polygon points="${x},${y} ${x + w},${y} ${x + w},${y + h} ${x},${y + h}"/>`;
const svg = (...shapes: string[]) => `<svg>${shapes.join('')}</svg>`;
const flat3 = { type: 'flat-end-mill' as const, diameterMm: 3 };
const base = {
  tool: flat3,
  depthMm: 1,
  depthPerPassMm: 1,
  stepoverPercent: 40,
  defaultMode: 'outline' as const,
};

/** x extent of all path points. */
const xRange = (paths: { points: [number, number][] }[]) => {
  const xs = paths.flatMap((p) => p.points.map((q) => q[0]));
  return [Math.min(...xs), Math.max(...xs)] as const;
};

describe('single contours as objects (Estlcam works per contour)', () => {
  // Box 0..100 with an inner hole 10..90 and a small hole 2..8 (y 2..8).
  const geo = artworkGeometry(
    svg(`<path d="M0,0 H100 V100 H0 Z M10,10 H90 V90 H10 Z M2,2 H8 V8 H2 Z"/>`),
    100,
  );

  it('copies one hole of a shape as an object of its own', () => {
    expect(geo.regions[0]!.loops).toHaveLength(3);
    const laid = layoutGeometry(geo, [{ shape: 0, loop: 2 }], {});
    const hole = laid.regions[1]!;
    expect(hole.loops).toHaveLength(1);
    expect(hole.copyOf).toBeUndefined();
    expect([hole.minX, hole.maxX]).toEqual([2, 8]);
  });

  it('cuts a part along its outer outline only when its holes are left alone', () => {
    const all = artworkToolpaths(geo, {
      ...base,
      modes: ['part'],
      throughDepthMm: 10,
      stockThicknessMm: 9,
      tabs: { count: 0, widthMm: 6, heightMm: 3 },
    });
    const outer = artworkToolpaths(geo, {
      ...base,
      modes: ['part'],
      throughDepthMm: 10,
      stockThicknessMm: 9,
      tabs: { count: 0, widthMm: 6, heightMm: 3 },
      outerOnly: [0],
    });
    // With its holes, the part mills the 80 × 80 hole out; outline only, every path is outside.
    expect(
      all.paths.some((p) => p.points.some(([x, y]) => x > 40 && x < 60 && y > 40 && y < 60)),
    ).toBe(true);
    expect(outer.paths.length).toBeGreaterThan(0);
    for (const p of outer.paths) {
      for (const [x, y] of p.points) expect(x < 0 || x > 100 || y < 0 || y > 100).toBe(true);
    }
  });
});

describe('start depth (Estlcam Starttiefe)', () => {
  const geo = artworkGeometry(svg(rect(0, 0, 20, 20)), 20);

  it('cuts a pocket from its start depth down by its own depth', () => {
    const { paths } = artworkToolpaths(geo, {
      ...base,
      modes: ['pocket'],
      regionDepthMm: { 0: 3 },
      regionStartDepthMm: { 0: 5 },
    });
    const depths = [...new Set(paths.map((p) => p.depthMm))].sort((a, b) => a - b);
    expect(depths).toEqual([6, 7, 8]);
    expect(paths.every((p) => p.startDepthMm === 5)).toBe(true);
  });

  it('steps an outline down from the start depth in the G-code', () => {
    const spec: MachiningSpecInput = {
      version: 1,
      name: 'start depth',
      stock: { widthMm: 40, depthMm: 40, thicknessMm: 19, material: 'MDF' },
      tool: { id: 't', name: 't', ...flat3 },
      cutting: { feedRateMmPerMin: 500, plungeRateMmPerMin: 200, depthPerPassMm: 2, safeZMm: 5 },
      operations: [
        {
          type: 'engrave-artwork',
          svg: svg(rect(0, 0, 20, 20)),
          widthMm: 20,
          depthMm: 4,
          regionModes: ['outline'],
          regionStartDepthMm: { '0': 5 },
        },
      ],
    };
    const job = generateJob(spec);
    expect(job.ok).toBe(true);
    const zs = job.gcode
      .map((l) => /^G1 .*Z(-[\d.]+)/.exec(l)?.[1])
      .filter((z): z is string => z !== undefined)
      .map(Number);
    // Passes at 7 and 9 mm below the top, none above the start depth.
    expect(Math.min(...zs)).toBe(-9);
    expect(zs.every((z) => z <= -5)).toBe(true);
    expect(zs).toContain(-7);
  });
});

describe('negative finishing allowance', () => {
  const geo = artworkGeometry(svg(rect(0, 0, 20, 20)), 20);
  const run = (mode: 'pocket' | 'part', finishMm: number) =>
    artworkToolpaths(geo, {
      ...base,
      modes: [mode],
      finishMm,
      throughDepthMm: 10,
      stockThicknessMm: 9,
      tabs: { count: 0, widthMm: 6, heightMm: 3 },
    }).paths;

  it('makes a pocket bigger by the amount', () => {
    const [a0, a1] = xRange(run('pocket', 0));
    const [b0, b1] = xRange(run('pocket', -0.3));
    expect(b0).toBeCloseTo(a0 - 0.3, 2);
    expect(b1).toBeCloseTo(a1 + 0.3, 2);
  });

  it('makes a part smaller by the amount, without a finishing pass', () => {
    const paths = run('part', -0.3);
    const [b0, b1] = xRange(paths);
    const [a0, a1] = xRange(run('part', 0));
    expect(b0).toBeCloseTo(a0 + 0.3, 2);
    expect(b1).toBeCloseTo(a1 - 0.3, 2);
    expect(paths.some((p) => p.finish)).toBe(false);
  });
});

describe('angle correction (Estlcam Winkelkorrektur)', () => {
  const spec = (rotationDeg: number): MachiningSpecInput => ({
    version: 1,
    name: 'angle',
    rotationDeg,
    stock: { widthMm: 40, depthMm: 40, thicknessMm: 19, material: 'MDF' },
    tool: { id: 't', name: 't', ...flat3 },
    cutting: { feedRateMmPerMin: 500, plungeRateMmPerMin: 200, depthPerPassMm: 2, safeZMm: 5 },
    operations: [
      {
        type: 'engrave-artwork',
        svg: svg(rect(0, 0, 20, 10)),
        widthMm: 20,
        depthMm: 1,
        regionModes: ['outline'],
      },
    ],
  });
  const xy = (gcode: string[]) =>
    gcode
      .map((l) => /^G[01] X(-?[\d.]+) Y(-?[\d.]+)/.exec(l))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => [Number(m[1]), Number(m[2])] as const);

  it('turns the whole program about X0 Y0', () => {
    const plain = generateJob(spec(0));
    const turned = generateJob(spec(30));
    expect(plain.ok && turned.ok).toBe(true);
    const a = xy(plain.gcode);
    const b = xy(turned.gcode);
    expect(b).toHaveLength(a.length);
    // 30° counter-clockwise about X0 Y0 (G-code rounds to 3 decimals).
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    a.forEach(([x, y], i) => {
      expect(b[i]![0]).toBeCloseTo(x * c - y * s, 1);
      expect(b[i]![1]).toBeCloseTo(x * s + y * c, 1);
    });
  });

  it('keeps the stock check in the workpiece coordinates', () => {
    expect(generateJob(spec(30)).diagnostics.some((d) => d.code === 'OUTSIDE_STOCK')).toBe(false);
  });
});

describe('text (Estlcam Text, text along a line)', () => {
  it('places text at a point and angle', () => {
    const [first] = textStrokes({ text: 'I', heightMm: 10, xMm: 5, yMm: 5, angleDeg: 90 }, []);
    // "I" is a vertical stroke; turned 90° it lies along −X from the start point.
    const ys = first!.map((p) => p[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.01);
    expect(Math.min(...first!.map((p) => p[0]))).toBeLessThan(5);
  });

  it('runs centred along an open line and bends with it', () => {
    const line: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 100],
    ];
    const strokes = textStrokes({ text: 'TIC TAC TOE', heightMm: 8, line: 0 }, [line]);
    const pts = strokes.flat();
    // Centred on the corner: some letters go up the second leg, on its left (−X) side.
    expect(pts.some(([x, y]) => x <= 100 && x >= 91 && y > 20)).toBe(true);
    expect(pts.some(([x, y]) => x < 100 && y >= 0 && y <= 8)).toBe(true);
    // Added as open lines after the drawing's own, they are engraved.
    const geo = layoutGeometry(
      { regions: [], lines: [line], widthMm: 100, heightMm: 100 },
      [],
      {},
      [{ text: 'TIC', heightMm: 8, line: 0 }],
    );
    expect(geo.lines[0]).toBe(line);
    expect(geo.lines.length).toBeGreaterThan(1);
  });
});
