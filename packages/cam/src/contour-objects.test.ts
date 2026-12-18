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

  it('lifts an object above the stock with a negative start level', () => {
    const { paths } = artworkToolpaths(geo, {
      ...base,
      modes: ['pocket'],
      regionDepthMm: { 0: 3 },
      regionStartDepthMm: { 0: -5 },
    });
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every((p) => p.startDepthMm === -5)).toBe(true);
    // Total depth is the cutting depth plus the start level: -2 mm, so the tool stays 2 mm above the stock.
    expect(Math.max(...paths.map((p) => p.depthMm))).toBeCloseTo(-2, 6);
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

describe('arcs on a part, as Estlcam writes it', () => {
  it('cuts the rounded corners of a rectangle as G3 and keeps the ramp', () => {
    const spec: MachiningSpecInput = {
      version: 1,
      name: 'rect part',
      stock: {
        widthMm: 70,
        depthMm: 50,
        thicknessMm: 3,
        material: 'MDF',
        spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1 },
      },
      tool: { id: 't', name: 't', ...flat3 },
      cutting: {
        feedRateMmPerMin: 600,
        plungeRateMmPerMin: 300,
        depthPerPassMm: 1,
        safeZMm: 5,
        spindleRpm: 24000,
        arcs: true,
        rampAngleDeg: 20,
        direction: 'climb',
      },
      operations: [
        {
          type: 'engrave-artwork',
          svg: svg(rect(0, 0, 60, 40)),
          widthMm: 60,
          depthMm: 3,
          regionModes: ['part'],
          defaultMode: 'part',
          tabs: { count: 0, widthMm: 3, heightMm: 1 },
        },
      ],
    };
    const job = generateJob(spec);
    expect(job.ok).toBe(true);
    // Four corners a lap, four laps (three passes and the ramp stretch): 16 arcs instead of chords.
    expect(job.gcode.filter((l) => l.startsWith('G3 ')).length).toBe(16);
    expect(job.gcode.length).toBeLessThan(120);
    expect(job.gcode.some((l) => /^G1 .*Z-3 /.test(l))).toBe(true);
  });
});

describe('open paths ramp in like Estlcam', () => {
  it('goes down on a ramp out and back along the first row of a linear pocket', () => {
    const spec: MachiningSpecInput = {
      version: 1,
      name: 'pocket ramp',
      stock: { widthMm: 70, depthMm: 50, thicknessMm: 19, material: 'MDF' },
      tool: { id: 't', name: 't', ...flat3 },
      cutting: {
        feedRateMmPerMin: 600,
        plungeRateMmPerMin: 300,
        depthPerPassMm: 1,
        safeZMm: 5,
        spindleRpm: 24000,
        rampAngleDeg: 20,
      },
      operations: [
        {
          type: 'engrave-artwork',
          svg: svg(rect(0, 0, 60, 40)),
          widthMm: 60,
          depthMm: 2,
          regionModes: ['pocket'],
          defaultMode: 'pocket',
          regionPocketing: { '0': 'linear' },
          stepoverPercent: 20,
        },
      ],
    };
    const job = generateJob(spec);
    expect(job.ok).toBe(true);
    // The first row of each depth goes down out and back: half the step each way.
    const ramps = job.gcode.filter((l) => /^G1 X[\d.]+ Y[\d.]+ Z-[\d.]+ F300$/.test(l));
    expect(ramps.length).toBeGreaterThanOrEqual(2);
  });
});

describe('negative start level in the G-code', () => {
  it('keeps every cut above the stock top and reports no cut into the material', () => {
    const spec: MachiningSpecInput = {
      version: 1,
      name: 'air',
      stock: { widthMm: 40, depthMm: 40, thicknessMm: 19, material: 'MDF' },
      tool: { id: 't', name: 't', ...flat3 },
      cutting: { feedRateMmPerMin: 500, plungeRateMmPerMin: 200, depthPerPassMm: 2, safeZMm: 5 },
      operations: [
        {
          type: 'engrave-artwork',
          svg: svg(rect(0, 0, 20, 20)),
          widthMm: 20,
          depthMm: 3,
          regionModes: ['outline'],
          regionStartDepthMm: { '0': -4 },
        },
      ],
    };
    const job = generateJob(spec);
    expect(job.ok).toBe(true);
    const zs = job.gcode
      .map((l) => /^G1 .*Z(-?[\d.]+)/.exec(l)?.[1])
      .filter((z): z is string => z !== undefined)
      .map(Number);
    expect(zs.length).toBeGreaterThan(0);
    // 3 mm deep from 4 mm above the stock top ends 1 mm above it.
    expect(Math.min(...zs)).toBeCloseTo(1, 6);
    expect(zs.every((z) => z > 0 && z <= 4)).toBe(true);
  });

  it('refuses a start level at or above the travel height', () => {
    const spec: MachiningSpecInput = {
      version: 1,
      name: 'too high',
      stock: { widthMm: 40, depthMm: 40, thicknessMm: 19, material: 'MDF' },
      tool: { id: 't', name: 't', ...flat3 },
      cutting: { feedRateMmPerMin: 500, plungeRateMmPerMin: 200, depthPerPassMm: 2, safeZMm: 5 },
      operations: [
        {
          type: 'engrave-artwork',
          svg: svg(rect(0, 0, 20, 20)),
          widthMm: 20,
          depthMm: 3,
          regionModes: ['outline'],
          regionStartDepthMm: { '0': -6 },
        },
      ],
    };
    const job = generateJob(spec);
    expect(job.ok).toBe(false);
    expect(job.diagnostics.some((d) => d.code === 'START_ABOVE_SAFE_HEIGHT')).toBe(true);
  });
});

describe('cleared depth: no passes in the air over a pocket (B-35)', () => {
  // A 40 × 40 pocket, 6 mm deep, cleared whole (outline only), and its 10 × 10 inner contour as
  // an object of its own, as in the tutorial.
  const drawing = svg(`<path d="M0,0 H40 V40 H0 Z M15,15 H25 V25 H15 Z"/>`);
  const geo = layoutGeometry(artworkGeometry(drawing, 40), [{ shape: 0, loop: 1 }], {});
  const opts = (inner: 'pocket' | 'outline' | 'drill') => ({
    ...base,
    depthPerPassMm: 2,
    modes: ['pocket' as const, inner],
    regionDepthMm: { 0: 6, 1: 10 },
    outerOnly: [0],
  });
  const innerPaths = <T extends { points: [number, number][] }>(paths: T[]) =>
    paths.filter((p) => p.points.every(([x, y]) => x > 15 && x < 25 && y > 15 && y < 25));

  it('starts a pocket inside a pocket at its floor and drops the rings above it', () => {
    const { paths } = artworkToolpaths(geo, opts('pocket'));
    const inner = innerPaths(paths).filter((p) => p.startDepthMm);
    expect(inner.length).toBeGreaterThan(0);
    for (const p of inner) {
      expect(p.startDepthMm).toBe(6);
      expect(p.depthMm).toBeGreaterThan(6);
    }
    // No ring of the inner pocket at 2, 4 or 6 mm is left: the outer pocket has its rings there.
    const shallowInner = paths.filter(
      (p) =>
        p.depthMm <= 6 && p.points.every(([x, y]) => x > 16.4 && x < 23.6 && y > 16.4 && y < 23.6),
    );
    const outerRings = artworkToolpaths(geo, {
      ...opts('pocket'),
      modes: ['pocket', 'skip'],
    }).paths;
    const shallowAlone = outerRings.filter(
      (p) =>
        p.depthMm <= 6 && p.points.every(([x, y]) => x > 16.4 && x < 23.6 && y > 16.4 && y < 23.6),
    );
    expect(shallowInner.length).toBe(shallowAlone.length);
  });

  it('starts a contour and a drilled hole inside a pocket at the floor', () => {
    const contour = artworkToolpaths(geo, opts('outline')).paths.find(
      (p) => p.closed && !p.singlePass,
    )!;
    expect(contour.startDepthMm).toBe(6);
    expect(contour.depthMm).toBe(10);
    const drill = artworkToolpaths(geo, opts('drill')).paths.find((p) => p.drill)!;
    expect(drill.startDepthMm).toBe(6);
  });

  it('keeps the full depth over a standing block or when the pocket comes later', () => {
    // With its hole, the pocket leaves the 10 × 10 block standing: the contour around it starts
    // at the top.
    const standing = artworkToolpaths(geo, { ...opts('outline'), outerOnly: [] }).paths.find(
      (p) => p.closed && !p.singlePass,
    )!;
    expect(standing.startDepthMm).toBeUndefined();
    // The inner contour as shape 0 and the pocket as shape 1: the contour is cut first.
    const swapped = layoutGeometry(
      artworkGeometry(
        svg(rect(15, 15, 10, 10), `<path d="M0,0 H40 V40 H0 Z M15,15 H25 V25 H15 Z"/>`),
        40,
      ),
      [],
      {},
    );
    const first = artworkToolpaths(swapped, {
      ...base,
      depthPerPassMm: 2,
      modes: ['outline', 'pocket'],
      regionDepthMm: { 0: 10, 1: 6 },
      outerOnly: [1],
    }).paths.find((p) => p.closed && !p.singlePass)!;
    expect(first.startDepthMm).toBeUndefined();
  });

  it('rapids down to 1 mm above the floor in the G-code', () => {
    const spec: MachiningSpecInput = {
      version: 1,
      name: 'cleared',
      stock: { widthMm: 60, depthMm: 60, thicknessMm: 19, material: 'MDF' },
      tool: { id: 't', name: 't', ...flat3 },
      cutting: { feedRateMmPerMin: 500, plungeRateMmPerMin: 200, depthPerPassMm: 2, safeZMm: 5 },
      operations: [
        {
          type: 'engrave-artwork',
          svg: drawing,
          widthMm: 40,
          depthMm: 6,
          regionModes: ['pocket', 'outline'],
          regionDepthMm: { '0': 6, '1': 10 },
          copies: [{ shape: 0, loop: 1 }],
          outerOnly: [0],
        },
      ],
    };
    const job = generateJob(spec);
    expect(job.ok, JSON.stringify(job.diagnostics)).toBe(true);
    const at = job.gcode.indexOf('G0 Z-5');
    expect(at).toBeGreaterThan(0);
    expect(job.gcode[at + 1]).toMatch(/^G1 Z-6 /);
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

  it('turns about a chosen point, which stays in place (B-37)', () => {
    const plain = generateJob(spec(0));
    const turned = generateJob({ ...spec(30), rotationCenterMm: [10, 5] });
    expect(turned.ok).toBe(true);
    const a = xy(plain.gcode);
    const b = xy(turned.gcode);
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    a.forEach(([x, y], i) => {
      // The program ends above X0 Y0, the work zero, in both.
      if (x === 0 && y === 0 && i === a.length - 1) return;
      expect(b[i]![0]).toBeCloseTo(10 + (x - 10) * c - (y - 5) * s, 1);
      expect(b[i]![1]).toBeCloseTo(5 + (x - 10) * s + (y - 5) * c, 1);
    });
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

describe('text alignment and direction (Estlcam, replayed)', () => {
  const line: [number, number][] = [
    [0, 20],
    [100, 20],
  ];
  const xs = (strokes: [number, number][][]) => strokes.flat().map((p) => p[0]);
  const ys = (strokes: [number, number][][]) => strokes.flat().map((p) => p[1]);
  const on = (extra: object) =>
    textStrokes({ text: 'HELLO', heightMm: 10, line: 0, font: 'sans', ...extra }, [line]);

  // Glyphs keep their side bearing, about 0.2 of the height, at either end.
  it('starts at the line start, ends at its end, or sits in the middle', () => {
    const left = xs(on({ align: 'left' }));
    const right = xs(on({ align: 'right' }));
    const centre = xs(on({}));
    expect(Math.min(...left)).toBeLessThan(3);
    expect(Math.max(...right)).toBeGreaterThan(97);
    expect((Math.min(...centre) + Math.max(...centre)) / 2).toBeCloseTo(50, 0);
  });

  it('justify spreads the text over the whole line', () => {
    const j = xs(on({ align: 'justify' }));
    expect(Math.min(...j)).toBeLessThan(3);
    expect(Math.max(...j)).toBeGreaterThan(97);
  });

  it('from the end nearest the click: reads backwards, below the line', () => {
    const back = on({ align: 'left', reverse: true });
    // It starts at x 100 and the letters hang below the line, upside down.
    expect(Math.max(...xs(back))).toBeGreaterThan(97);
    expect(Math.max(...ys(back))).toBeLessThanOrEqual(20.01);
    expect(Math.min(...ys(back))).toBeLessThan(11);
    expect(Math.min(...ys(on({ align: 'left' })))).toBeGreaterThanOrEqual(19.99);
  });

  it('free text hangs left, centre or right of its point', () => {
    const at = (align?: 'left' | 'centre' | 'right') =>
      xs(textStrokes({ text: 'HELLO', heightMm: 10, xMm: 50, yMm: 0, font: 'sans', align }, []));
    expect(Math.min(...at())).toBeGreaterThanOrEqual(49.9);
    expect(Math.max(...at('right'))).toBeLessThanOrEqual(50.1);
    const c = at('centre');
    expect((Math.min(...c) + Math.max(...c)) / 2).toBeCloseTo(50, 0);
  });
});

describe('tiles: a job larger than the machine (B-36)', () => {
  // Drawing 160 mm wide, centred on a 200 mm board: drawing X 0 is board X 20.
  const spec = (shapes: string[], tile: MachiningSpecInput['tile']): MachiningSpecInput => ({
    version: 1,
    name: 'tiles',
    stock: { widthMm: 200, depthMm: 40, thicknessMm: 19, material: 'MDF' },
    tool: { id: 't', name: 't', ...flat3 },
    cutting: { feedRateMmPerMin: 500, plungeRateMmPerMin: 200, depthPerPassMm: 2, safeZMm: 5 },
    tile,
    operations: [
      {
        type: 'engrave-artwork',
        svg: svg(...shapes),
        widthMm: 160,
        depthMm: 1,
        regionModes: shapes.map(() => 'outline' as const),
      },
    ],
  });
  const xs = (gcode: string[]) =>
    gcode
      .map((l) => /^G[01] X(-?[\d.]+)/.exec(l)?.[1])
      .filter((v): v is string => v !== undefined)
      .map(Number);
  const left = rect(0, 0, 20, 20);
  const right = rect(140, 0, 20, 20);
  const tile = (index: number) => ({
    index,
    count: 2,
    fromMm: index * 100,
    toMm: (index + 1) * 100,
    shiftMm: index * 100,
  });

  it('keeps the objects of one tile and moves them by the pitch', () => {
    const first = generateJob(spec([left, right], tile(0)));
    const second = generateJob(spec([left, right], tile(1)));
    expect(first.ok, JSON.stringify(first.diagnostics)).toBe(true);
    expect(second.ok, JSON.stringify(second.diagnostics)).toBe(true);
    // Tile 1: the left square at board X 20..40.
    expect(Math.max(...xs(first.gcode))).toBeLessThan(42);
    // Tile 2: the right square (board X 160..180) is cut at 60..80 after the board moved 100 mm.
    const x2 = xs(second.gcode).filter((x) => x !== 0);
    expect(Math.min(...x2)).toBeGreaterThan(57);
    expect(Math.max(...x2)).toBeLessThan(83);
    expect(second.gcode.some((l) => l.startsWith('(Tile 2 of 2'))).toBe(true);
  });

  it('refuses an object across the tile edge', () => {
    const job = generateJob(spec([left, rect(70, 0, 20, 20), right], tile(0)));
    expect(job.ok).toBe(false);
    expect(job.diagnostics.map((d) => d.code)).toContain('TILE_SPLITS_OBJECT');
  });
});
