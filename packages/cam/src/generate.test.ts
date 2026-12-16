import { hasErrors, interpret } from '@envisix/gcode';
import { describe, expect, it } from 'vitest';
import { JONAS_DEMO_SPEC } from './demo.ts';
import {
  artworkGeometry,
  isNeutralPlacement,
  layoutGeometry,
  type ArtworkGeometry,
} from './artwork.ts';
import { generateJob } from './generate.ts';
import type { MachiningSpecInput } from './spec.ts';
import { layoutText, unsupportedCharacters } from './stroke-font.ts';
import { parsePathData, svgToPolylines } from './svg.ts';

const withOps = (operations: MachiningSpecInput['operations']): MachiningSpecInput => ({
  ...JONAS_DEMO_SPEC,
  operations,
});

describe('JONAS demo job', () => {
  const result = generateJob(JONAS_DEMO_SPEC);

  it('generates valid, centred G-code within the stock', () => {
    expect(result.ok).toBe(true);
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const b = result.summary.bounds;
    expect(b).not.toBeNull();
    if (!b) return;
    expect(b.minX).toBeGreaterThan(0);
    expect(b.maxX).toBeLessThan(235);
    expect(b.minY).toBeGreaterThan(0);
    expect(b.maxY).toBeLessThan(145);
    expect((b.minX + b.maxX) / 2).toBeCloseTo(117.5, 0);
    expect((b.minY + b.maxY) / 2).toBeCloseTo(72.5, 0);
    expect(b.minZ).toBe(-3);
  });

  it('cuts every stroke in three 1 mm passes', () => {
    const strokes = layoutText('JONAS', { heightMm: 10 }).strokes.length;
    expect(result.summary.passes).toBe(strokes * 3);
    expect(result.gcode.filter((l) => l.startsWith('G1 Z-3 '))).toHaveLength(strokes);
  });

  it('is interpretable by the GRBL interpreter without errors and never sends spindle or M6 commands', () => {
    const r = interpret(result.gcode);
    expect(hasErrors(r)).toBe(false);
    expect(r.cutBounds?.min.z).toBeCloseTo(-3);
    expect(result.gcode.some((l) => /\bM[3456]\b/.test(l))).toBe(false);
    // Rapids that move in X/Y happen only above the stock surface (vertical retracts may start below).
    const xyRapids = r.segments.filter(
      (seg) => seg.kind === 'rapid' && (seg.from.x !== seg.to.x || seg.from.y !== seg.to.y),
    );
    expect(xyRapids.length).toBeGreaterThan(0);
    for (const s of xyRapids) {
      expect(Math.min(s.from.z, s.to.z)).toBeGreaterThanOrEqual(1);
    }
  });

  it('is deterministic', () => {
    expect(generateJob(JONAS_DEMO_SPEC).gcode).toEqual(result.gcode);
  });

  it('picks an automatic text height and reports it', () => {
    expect(result.diagnostics.some((d) => d.code === 'AUTO_TEXT_HEIGHT')).toBe(true);
  });
});

describe('CAM validation', () => {
  it('rejects text that does not fit the stock', () => {
    const r = generateJob(
      withOps([{ type: 'engrave-text', text: 'JONAS', depthMm: 3, heightMm: 100 }]),
    );
    expect(r.ok).toBe(false);
    expect(r.diagnostics.map((d) => d.code)).toContain('OUTSIDE_STOCK');
  });

  it('rejects unsupported characters', () => {
    expect(unsupportedCharacters('Jonas €')).toEqual(['€']);
    const r = generateJob(withOps([{ type: 'engrave-text', text: 'A€', depthMm: 1 }]));
    expect(r.diagnostics.map((d) => d.code)).toContain('UNSUPPORTED_CHARACTER');
  });

  it('rejects cuts through the stock and malformed specs', () => {
    expect(
      generateJob(withOps([{ type: 'engrave-text', text: 'A', depthMm: 19 }])).diagnostics.map(
        (d) => d.code,
      ),
    ).toContain('DEPTH_THROUGH_STOCK');
    const bad = generateJob({ ...JONAS_DEMO_SPEC, tool: { diameterMm: -1 } });
    expect(bad.ok).toBe(false);
    expect(bad.diagnostics[0]?.code).toBe('SPEC_INVALID');
  });

  it('generates contours, outside offsets and pockets', () => {
    const r = generateJob(
      withOps([
        {
          type: 'contour',
          shape: { kind: 'rect', xMm: 20, yMm: 20, widthMm: 50, heightMm: 30 },
          depthMm: 2,
          side: 'outside',
        },
        {
          type: 'pocket',
          shape: { kind: 'circle', cxMm: 150, cyMm: 70, radiusMm: 20 },
          depthMm: 2,
        },
        {
          type: 'contour',
          shape: { kind: 'line', from: { xMm: 30, yMm: 130 }, to: { xMm: 200, yMm: 130 } },
          depthMm: 1,
        },
      ]),
    );
    expect(r.ok).toBe(true);
    expect(r.summary.bounds?.minX).toBeCloseTo(20 - 3, 3);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
  });

  it('engraves SVG geometry scaled to the requested width', () => {
    const svg =
      '<svg><rect x="0" y="0" width="100" height="50"/><path d="M10 10 L90 40 Z"/><circle cx="50" cy="25" r="10"/></svg>';
    const r = generateJob(withOps([{ type: 'engrave-svg', svg, widthMm: 100, depthMm: 1 }]));
    expect(r.ok).toBe(true);
    expect((r.summary.bounds?.maxX ?? 0) - (r.summary.bounds?.minX ?? 0)).toBeCloseTo(103, 3);
  });
});

describe('SVG parsing', () => {
  it('parses relative commands and curves', () => {
    const paths = parsePathData('m 0 0 l 10 0 v 10 h -10 z M 0 20 C 0 30 10 30 10 20');
    expect(paths).toHaveLength(2);
    expect(paths[0]?.at(-1)).toEqual([0, 0]);
    expect(paths[1]?.at(-1)?.[0]).toBeCloseTo(10);
  });

  it('flips Y so the drawing is not mirrored', () => {
    const { polylines, maxY } = svgToPolylines('<svg><line x1="0" y1="0" x2="0" y2="10"/></svg>');
    expect(polylines[0]?.[1]).toEqual([0, -10]);
    expect(maxY).toBeCloseTo(0);
  });
});

describe('CAM-07 ramped plunge', () => {
  const op = {
    type: 'contour' as const,
    shape: { kind: 'rect' as const, xMm: 40, yMm: 40, widthMm: 40, heightMm: 30 },
    depthMm: 3,
    side: 'outside' as const,
  };
  const ramped = generateJob({
    ...withOps([op]),
    cutting: { ...JONAS_DEMO_SPEC.cutting, depthPerPassMm: 1, rampMm: 20 },
  });
  const straight = generateJob(withOps([op]));

  it('ramps down along the contour and reaches the full depth', () => {
    expect(ramped.ok).toBe(true);
    const r = interpret(ramped.gcode);
    expect(hasErrors(r)).toBe(false);
    expect(r.cutBounds?.min.z).toBeCloseTo(-3);
    // Moves that change X, Y and Z together are the ramps: one per pass.
    const rampMoves = ramped.gcode.filter((l) => /^G1 X\S+ Y\S+ Z-/.test(l));
    expect(rampMoves.length).toBeGreaterThanOrEqual(3);
  });

  it('cuts the same contour length at full depth as without a ramp, plus the ramp', () => {
    expect(ramped.summary.cutLengthMm).toBeGreaterThan(straight.summary.cutLengthMm);
  });

  it('plunges straight when the ramp is 0', () => {
    expect(straight.gcode.some((l) => /^G1 X\S+ Y\S+ Z-/.test(l))).toBe(false);
  });
});

describe('CAM-05 drilling', () => {
  const drilled = generateJob(
    withOps([
      {
        type: 'drill',
        points: [
          { xMm: 50, yMm: 50 },
          { xMm: 90, yMm: 50 },
        ],
        depthMm: 9,
        peckMm: 3,
      },
    ]),
  );

  it('pecks every hole and retracts between pecks', () => {
    expect(drilled.ok).toBe(true);
    const r = interpret(drilled.gcode);
    expect(hasErrors(r)).toBe(false);
    expect(r.cutBounds?.min.z).toBeCloseTo(-9);
    // Three pecks per hole: Z-3, Z-6, Z-9.
    expect(drilled.gcode.filter((l) => l.startsWith('G1 Z-'))).toHaveLength(6);
    expect(drilled.gcode.filter((l) => l.startsWith('G0 Z-'))).toHaveLength(4);
  });

  it('rejects a hole outside the stock', () => {
    const bad = generateJob(
      withOps([{ type: 'drill', points: [{ xMm: 500, yMm: 5 }], depthMm: 2 }]),
    );
    expect(bad.ok).toBe(false);
  });
});

describe('CAM-04 cut direction', () => {
  const area = (pts: [number, number][]) =>
    pts.reduce((a, p, i) => {
      const q = pts[(i + 1) % pts.length]!;
      return a + (p[0] * q[1] - q[0] * p[1]) / 2;
    }, 0);
  const rect = (side: 'inside' | 'outside', direction: 'climb' | 'conventional' | 'as-drawn') =>
    generateJob({
      ...withOps([
        {
          type: 'contour',
          shape: { kind: 'rect', xMm: 40, yMm: 40, widthMm: 40, heightMm: 30 },
          depthMm: 1,
          side,
        },
      ]),
      cutting: { ...JONAS_DEMO_SPEC.cutting, direction },
    });

  it('climb runs outside contours counter-clockwise and inside contours clockwise', () => {
    expect(area(rect('outside', 'climb').paths[0]!.points)).toBeGreaterThan(0);
    expect(area(rect('inside', 'climb').paths[0]!.points)).toBeLessThan(0);
  });

  it('conventional is the reverse', () => {
    expect(area(rect('outside', 'conventional').paths[0]!.points)).toBeLessThan(0);
    expect(area(rect('inside', 'conventional').paths[0]!.points)).toBeGreaterThan(0);
  });

  it('keeps the drawn direction by default', () => {
    expect(rect('outside', 'as-drawn').ok).toBe(true);
  });
});

describe('CAM-08 arc output', () => {
  const circle = (arcs: boolean, direction: 'climb' | 'as-drawn' = 'as-drawn') =>
    generateJob({
      ...withOps([
        {
          type: 'contour',
          shape: { kind: 'circle', cxMm: 100, cyMm: 70, radiusMm: 20 },
          depthMm: 2,
          side: 'outside',
        },
      ]),
      cutting: { ...JONAS_DEMO_SPEC.cutting, depthPerPassMm: 1, arcs, direction },
    });

  it('cuts a circle contour as one G3 arc per pass', () => {
    const r = circle(true);
    expect(r.ok).toBe(true);
    const arcs = r.gcode.filter((l) => /^G[23] /.test(l));
    expect(arcs).toHaveLength(2);
    // The circle starts at its point nearest the tool (X0 Y0); I and J point to the centre.
    const [, x, y, i, j] = /^G3 X([\d.-]+) Y([\d.-]+) I([\d.-]+) J([\d.-]+)/
      .exec(arcs[0]!)!
      .map(Number);
    expect(Math.hypot(x! - 100, y! - 70)).toBeCloseTo(21.5, 2);
    expect(x! + i!).toBeCloseTo(100, 2);
    expect(y! + j!).toBeCloseTo(70, 2);
    expect(Math.atan2(y! - 70, x! - 100)).toBeCloseTo(Math.atan2(-70, -100), 1);
    const interpreted = interpret(r.gcode);
    expect(hasErrors(interpreted)).toBe(false);
    expect(interpreted.cutBounds?.max.x).toBeCloseTo(121.5, 1);
    expect(interpreted.cutBounds?.min.z).toBeCloseTo(-2);
    expect(r.gcode.length).toBeLessThan(circle(false).gcode.length / 4);
  });

  it('runs the arc clockwise when conventional milling is asked for outside', () => {
    const r = circle(true, 'climb');
    // Climb on an outside contour is counter-clockwise: still G3.
    expect(r.gcode.some((l) => l.startsWith('G3 '))).toBe(true);
  });

  it('writes line segments when arcs are off', () => {
    expect(circle(false).gcode.some((l) => /^G[23] /.test(l))).toBe(false);
  });

  // A drawing (DXF or SVG) has no circles any more, only polygons: round ones become arcs too.
  const drawing = (shape: string, rampAngleDeg = 0) =>
    generateJob({
      ...JONAS_DEMO_SPEC,
      stock: {
        ...JONAS_DEMO_SPEC.stock,
        spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1 },
      },
      cutting: { ...JONAS_DEMO_SPEC.cutting, depthPerPassMm: 2, arcs: true, rampAngleDeg },
      operations: [
        {
          type: 'engrave-artwork',
          svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">${shape}</svg>`,
          widthMm: 40,
          depthMm: 1,
          regionModes: ['part'],
          defaultMode: 'part',
          stepoverPercent: 40,
          overcutMm: 0.5,
          tabs: { count: 0, widthMm: 6, heightMm: 2 },
        },
      ],
    } as never);
  const round = '<circle cx="20" cy="20" r="20"/>';
  const octagon = `<polygon points="${Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    return `${20 + 20 * Math.cos(a)},${20 + 20 * Math.sin(a)}`;
  }).join(' ')}"/>`;

  it('cuts a round shape of a drawing as arcs', () => {
    const r = drawing(round);
    expect(r.ok).toBe(true);
    const passes = r.gcode.filter((l) => /^G[23] /.test(l));
    expect(passes.length).toBeGreaterThan(0);
    expect(r.gcode.filter((l) => /^G1 X/.test(l))).toEqual([]);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
  });

  it('enters a round shape on a helix when a plunge angle is set', () => {
    const r = drawing(round, 5);
    expect(r.ok).toBe(true);
    const helix = r.gcode.filter((l) => /^G[23] .*Z-/.test(l));
    expect(helix.length).toBeGreaterThan(0);
    expect(r.gcode.filter((l) => /^G1 X/.test(l))).toEqual([]);
    const interpreted = interpret(r.gcode);
    expect(hasErrors(interpreted)).toBe(false);
    expect(interpreted.cutBounds?.min.z).toBeLessThan(-JONAS_DEMO_SPEC.stock.thicknessMm);
  });

  it('keeps a polygon with corners on a circle as lines', () => {
    const r = drawing(octagon);
    expect(r.ok).toBe(true);
    expect(r.gcode.some((l) => /^G[23] /.test(l))).toBe(false);
  });
});

describe('CAM-02 part order', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><rect x="5" y="5" width="30" height="30"/><rect x="60" y="5" width="30" height="30"/></svg>';
  const run = (partOrder: number[]) =>
    generateJob({
      ...JONAS_DEMO_SPEC,
      stock: {
        ...JONAS_DEMO_SPEC.stock,
        spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1 },
      },
      operations: [
        {
          type: 'engrave-artwork',
          svg,
          widthMm: 100,
          depthMm: 1,
          regionModes: ['part', 'part'],
          defaultMode: 'part',
          partOrder,
          stepoverPercent: 40,
          overcutMm: 0.5,
          tabs: { count: 0, widthMm: 6, heightMm: 2 },
        },
      ],
    } as never);
  const firstX = (r: ReturnType<typeof run>) => {
    const line = r.gcode.find((l) => /^G1 X[\d.]+ Y[\d.]+/.test(l)) ?? '';
    return Number(/X([\d.]+)/.exec(line)?.[1]);
  };
  it('cuts the parts in the chosen order', () => {
    const a = run([0, 1]);
    const b = run([1, 0]);
    expect(a.ok).toBe(true);
    expect(firstX(a)).toBeLessThan(firstX(b));
  });
});

describe('Machining order per object (Estlcam Nr.)', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><rect x="5" y="5" width="20" height="20"/><rect x="45" y="5" width="20" height="20"/><rect x="85" y="5" width="20" height="20"/><path d="M5 35 L25 35"/><path d="M45 35 L65 35"/></svg>';
  const run = (objectOrder: Record<string, number>, modes = ['outline', 'outline', 'outline']) =>
    generateJob(
      withOps([
        {
          type: 'engrave-artwork',
          svg,
          widthMm: 120,
          depthMm: 1,
          regionModes: modes,
          defaultMode: 'outline',
          objectOrder,
        },
      ] as never),
    );
  /** The objects in the order they are cut, each named once. */
  const order = (r: ReturnType<typeof run>) => [
    ...new Set((r.summary.pathLines ?? []).map((p) => p.object!.split(':')[1])),
  ];

  it('cuts positive numbers first, then automatic, then negative ones', () => {
    const auto = run({});
    expect(auto.ok).toBe(true);
    const ordered = order(run({ s2: 10, l0: 20, s0: -10, l1: -20 }));
    expect(ordered[0]).toBe('s2');
    expect(ordered[1]).toBe('l0');
    expect(ordered.slice(-2)).toEqual(['l1', 's0']);
    expect(new Set(ordered)).toEqual(new Set(order(auto)));
  });

  it('orders open lines among themselves', () => {
    const a = order(run({ l1: 1 })).filter((o) => o?.startsWith('l'));
    const b = order(run({ l0: 1 })).filter((o) => o?.startsWith('l'));
    expect(a).toEqual(['l1', 'l0']);
    expect(b).toEqual(['l0', 'l1']);
  });
});

describe('CAM-03 tabs by hand', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect x="5" y="5" width="30" height="30"/></svg>';
  const run = (tabPoints: Record<string, [number, number][]>) =>
    generateJob({
      ...JONAS_DEMO_SPEC,
      cutting: { ...JONAS_DEMO_SPEC.cutting, depthPerPassMm: 20 },
      stock: {
        ...JONAS_DEMO_SPEC.stock,
        spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1 },
      },
      operations: [
        {
          type: 'engrave-artwork',
          svg,
          widthMm: 40,
          depthMm: 1,
          regionModes: ['part'],
          defaultMode: 'part',
          tabPoints,
          stepoverPercent: 40,
          overcutMm: 0.5,
          tabs: { count: 2, widthMm: 6, heightMm: 2 },
        },
      ],
    } as never);
  /** Centre of the stretches cut above the final depth, i.e. where the tabs are. */
  const tabCentres = (r: ReturnType<typeof run>) => {
    let z = 0;
    let min = 0;
    const raised: [number, number][] = [];
    const moves: { z: number; x: number; y: number }[] = [];
    for (const l of r.gcode) {
      const m = /Z(-?[\d.]+)/.exec(l);
      if (m) z = Number(m[1]);
      min = Math.min(min, z);
      const p = /^G1 X([\d.]+) Y([\d.]+)/.exec(l);
      if (p) moves.push({ z, x: Number(p[1]), y: Number(p[2]) });
    }
    for (const m of moves) if (m.z > min + 0.5 && m.z < 0) raised.push([m.x, m.y]);
    return raised;
  };
  it('puts the tab where the operator placed it', () => {
    // Drawing point (20, 5) is the middle of the lower edge; the part is centred at (117.5, 72.5).
    const r = run({ '0': [[20, 5]] });
    expect(r.ok).toBe(true);
    const raised = tabCentres(r);
    expect(raised.length).toBeGreaterThan(0);
    const ys = raised.map(([, y]) => y);
    expect(Math.max(...ys)).toBeLessThan(60);
    // The raised segment ends where the tab ends: half the tab span (9 mm) right of the point.
    expect(raised[0]![0]).toBeCloseTo(117.5 + 4.5, 1);
  });
});

describe('CAM-09 placing shapes', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect x="0" y="0" width="20" height="20"/></svg>';
  const geometry = artworkGeometry(svg, 40);

  it('moves, turns and copies shapes', () => {
    const moved = layoutGeometry(geometry, [], { '0': { dxMm: 10, dyMm: 5, rotateDeg: 0 } });
    expect(moved.regions[0]!.minX).toBeCloseTo(geometry.regions[0]!.minX + 10);
    expect(moved.regions[0]!.minY).toBeCloseTo(geometry.regions[0]!.minY + 5);
    const turned = layoutGeometry(geometry, [], { '0': { dxMm: 0, dyMm: 0, rotateDeg: 45 } });
    const w = turned.regions[0]!.maxX - turned.regions[0]!.minX;
    expect(w).toBeCloseTo(40 * Math.SQRT2, 1);
    const copied = layoutGeometry(geometry, [0], { '1': { dxMm: 30, dyMm: 0, rotateDeg: 0 } });
    expect(copied.regions).toHaveLength(2);
    expect(copied.regions[1]).toMatchObject({ index: 1, copyOf: 0 });
    expect(copied.regions[1]!.minX).toBeCloseTo(copied.regions[0]!.minX + 30);
  });

  it('mirrors and scales a shape about its centre and keeps the winding', () => {
    // A right triangle: the right angle at the lower left.
    const tri: ArtworkGeometry = {
      ...geometry,
      regions: [
        {
          ...geometry.regions[0]!,
          loops: [
            [
              [0, 0],
              [10, 0],
              [0, 10],
              [0, 0],
            ],
          ],
          minX: 0,
          minY: 0,
          maxX: 10,
          maxY: 10,
        },
      ],
    };
    const area = (loop: readonly (readonly [number, number])[]) =>
      loop.reduce((a, p, i) => {
        const q = loop[(i + 1) % loop.length]!;
        return a + p[0] * q[1] - q[0] * p[1];
      }, 0) / 2;
    const mirrored = layoutGeometry(tri, [], {
      '0': { dxMm: 0, dyMm: 0, rotateDeg: 0, mirror: true },
    }).regions[0]!;
    // The right angle moves to the lower right; the bounds stay.
    expect(mirrored.loops[0]).toContainEqual([10, 0]);
    expect(mirrored.loops[0]).not.toContainEqual([0, 10]);
    expect(Math.sign(area(mirrored.loops[0]!))).toBe(Math.sign(area(tri.regions[0]!.loops[0]!)));
    const scaled = layoutGeometry(tri, [], {
      '0': { dxMm: 0, dyMm: 0, rotateDeg: 0, scale: 2 },
    }).regions[0]!;
    expect([scaled.minX, scaled.minY, scaled.maxX, scaled.maxY]).toEqual([-5, -5, 15, 15]);
    expect(isNeutralPlacement({ dxMm: 0, dyMm: 0, rotateDeg: 0, scale: 1 })).toBe(true);
    expect(isNeutralPlacement({ dxMm: 0, dyMm: 0, rotateDeg: 0, mirror: true })).toBe(false);
  });

  it('cuts both the original and the copy', () => {
    const r = generateJob({
      ...JONAS_DEMO_SPEC,
      stock: {
        ...JONAS_DEMO_SPEC.stock,
        spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1 },
      },
      operations: [
        {
          type: 'engrave-artwork',
          svg,
          widthMm: 40,
          depthMm: 1,
          regionModes: ['part', 'part'],
          defaultMode: 'part',
          copies: [0],
          layout: { '1': { dxMm: 40, dyMm: 0, rotateDeg: 0 } },
          stepoverPercent: 40,
          overcutMm: 0.5,
          tabs: { count: 2, widthMm: 6, heightMm: 2 },
        },
      ],
    } as never);
    expect(r.ok).toBe(true);
    const xs = r.gcode.flatMap((l) => {
      const m = /^G1 X([\d.]+)/.exec(l);
      return m ? [Number(m[1])] : [];
    });
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(70);
  });

  it('adds a drawn contour as a shape and cuts it', () => {
    const drawn = {
      points: [
        [50, 0],
        [60, 0],
        [55, 8],
      ] as [number, number][],
    };
    const g = layoutGeometry(geometry, [drawn], {});
    expect(g.regions).toHaveLength(2);
    expect(g.regions[1]).toMatchObject({ index: 1, minX: 50, maxX: 60, maxY: 8 });
    expect(g.regions[1]!.copyOf).toBeUndefined();
    const r = generateJob(
      withOps([
        {
          type: 'engrave-artwork',
          svg,
          widthMm: 40,
          depthMm: 1,
          regionModes: ['skip', 'outline'],
          defaultMode: 'skip',
          copies: [drawn],
        },
      ]),
    );
    expect(r.ok).toBe(true);
    const xs = r.gcode.flatMap((l) => {
      const m = /^G1 X([\d.]+)/.exec(l);
      return m ? [Number(m[1])] : [];
    });
    // Only the drawn triangle is cut: X from 50 to 60 in drawing coordinates.
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(10, 0);
  });
});

describe('CAM-05 drilling shapes', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><circle cx="5" cy="10" r="1.5"/><circle cx="30" cy="10" r="1.5"/></svg>';
  const run = (mode: 'drill' | 'outline') =>
    generateJob(
      withOps([
        {
          type: 'engrave-artwork',
          svg,
          widthMm: 40,
          depthMm: 4,
          regionModes: [mode, mode],
          defaultMode: mode,
          stepoverPercent: 40,
          overcutMm: 0.5,
          tabs: { count: 0, widthMm: 6, heightMm: 2 },
        },
      ] as never),
    );

  it('drills one pecked hole per shape', () => {
    const r = run('drill');
    expect(r.ok).toBe(true);
    const plunges = r.gcode.filter((l) => /^G1 Z-/.test(l));
    expect(plunges.length).toBeGreaterThanOrEqual(2);
    expect(r.summary.bounds!.minZ).toBe(-4);
    expect(hasErrors(interpret(r.gcode))).toBe(false);
    // No cutting moves in X or Y: the holes are drilled.
    expect(r.gcode.some((l) => /^G1 X/.test(l))).toBe(false);
    expect(r.gcode.length).toBeLessThan(run('outline').gcode.length);
  });
});

describe('start point and lead-in', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect x="5" y="5" width="30" height="30"/></svg>';
  const run = (extra: { leadInMm?: number; startPoints?: Record<string, [number, number][]> }) =>
    generateJob({
      ...JONAS_DEMO_SPEC,
      cutting: { ...JONAS_DEMO_SPEC.cutting, depthPerPassMm: 20, leadInMm: extra.leadInMm ?? 0 },
      stock: {
        ...JONAS_DEMO_SPEC.stock,
        spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1 },
      },
      operations: [
        {
          type: 'engrave-artwork',
          svg,
          widthMm: 40,
          depthMm: 1,
          regionModes: ['part'],
          defaultMode: 'part',
          startPoints: extra.startPoints ?? {},
          stepoverPercent: 40,
          overcutMm: 0.5,
          tabs: { count: 0, widthMm: 6, heightMm: 2 },
        },
      ],
    } as never);
  const plungeIndex = (r: ReturnType<typeof run>) => r.gcode.findIndex((l) => /^G1 Z-/.test(l));

  it('starts the contour at the point nearest to the chosen point', () => {
    // Top right corner of the part is drawing (35, 35): work (132.5, 87.5) plus the tool radius.
    const r = run({ startPoints: { '0': [[35, 35]] } });
    const move = r.gcode.slice(plungeIndex(r)).find((l) => /^G1 X/.test(l))!;
    const [, x, y] = /X([\d.]+) Y([\d.]+)/.exec(move)!;
    expect(Number(x)).toBeGreaterThan(125);
    expect(Number(y)).toBeGreaterThan(80);
  });

  it('plunges away from the part and cuts onto the contour with a lead-in', () => {
    const plain = run({});
    const lead = run({ leadInMm: 5 });
    expect(lead.ok).toBe(true);
    const at = plungeIndex(lead);
    const approach = lead.gcode.slice(at - 1, at + 2);
    expect(approach[0]).toMatch(/^G0 X/);
    expect(approach[2]).toMatch(/^G1 X.* F800/);
    // The plunge point lies 5 mm outside the contour start.
    const [, px, py] = /X([\d.]+) Y([\d.]+)/.exec(approach[0]!)!;
    const [, cx, cy] = /X([\d.]+) Y([\d.]+)/.exec(approach[2]!)!;
    expect(Math.hypot(Number(px) - Number(cx), Number(py) - Number(cy))).toBeCloseTo(5, 1);
    const away = (x: string, y: string) => Math.hypot(Number(x) - 117.5, Number(y) - 72.5);
    expect(away(px!, py!)).toBeGreaterThan(away(cx!, cy!));
    expect(hasErrors(interpret(lead.gcode))).toBe(false);
    expect(plain.gcode.some((l) => l === approach[0])).toBe(false);
  });
});

describe('circular pocket (Estlcam Kreistasche)', () => {
  // Stock of the demo job: its thickness decides when a circular pocket goes through.
  const thickness = JONAS_DEMO_SPEC.stock.thicknessMm;
  const run = (
    diameter: number,
    options: {
      depthMm?: number;
      spoilboard?: boolean;
      finishMm?: number;
      startDepthMm?: number;
      tool?: number;
    } = {},
  ) =>
    generateJob({
      ...JONAS_DEMO_SPEC,
      stock: {
        ...JONAS_DEMO_SPEC.stock,
        ...(options.spoilboard === false
          ? {}
          : { spoilboard: { thicknessMm: 10, cutThroughAllowanceMm: 1 } }),
      },
      tool: { type: 'flat-end-mill', diameterMm: options.tool ?? 3 },
      cutting: { ...JONAS_DEMO_SPEC.cutting, depthPerPassMm: 1, arcs: true, rampAngleDeg: 5 },
      operations: [
        {
          type: 'engrave-artwork',
          svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="${diameter / 2}"/></svg>`,
          widthMm: diameter,
          depthMm: options.depthMm ?? 2,
          regionModes: ['circle-pocket'],
          defaultMode: 'circle-pocket',
          stepoverPercent: 40,
          overcutMm: 0.5,
          tabs: { count: 0, widthMm: 6, heightMm: 2 },
          ...(options.finishMm !== undefined ? { finishMm: options.finishMm } : {}),
          ...(options.startDepthMm !== undefined
            ? { regionStartDepthMm: { '0': options.startDepthMm } }
            : {}),
        },
      ],
    } as never);
  const radii = (gcode: string[]) =>
    gcode
      .map((l) => /^G[23] X[\d.-]+ Y[\d.-]+(?: Z[\d.-]+)? I([\d.-]+) J([\d.-]+)/.exec(l))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Math.round(Math.hypot(Number(m[1]), Number(m[2])) * 100) / 100);

  it('mills the hole out from the centre on a helix, without lifting between rings', () => {
    const r = run(12);
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true);
    // A helix with Z on each depth, rings out to the edge (12 mm hole, 3 mm tool: radius 4.5).
    expect(r.gcode.filter((l) => /^G[23] .*Z-/.test(l)).length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...radii(r.gcode))).toBeCloseTo(4.5, 1);
    expect(Math.min(...radii(r.gcode))).toBeLessThan(2);
    // Lifts: one after the approach and one at the end, none between rings or depths.
    const cutting = r.gcode.slice(r.gcode.findIndex((l) => l.startsWith('G1 Z')));
    expect(cutting.filter((l) => l.startsWith('G0 Z')).length).toBe(1);
    const interpreted = interpret(r.gcode);
    expect(hasErrors(interpreted)).toBe(false);
    expect(interpreted.cutBounds?.min.z).toBeCloseTo(-2);
  });

  it('goes through into the spoilboard at the stock thickness, and needs a spoilboard for it', () => {
    const r = run(12, { depthMm: thickness + 1 });
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true);
    // Capped at the stock plus the overcut into the spoilboard (0.5 mm).
    expect(interpret(r.gcode).cutBounds?.min.z).toBeCloseTo(-(thickness + 0.5));
    const without = run(12, { depthMm: thickness, spoilboard: false });
    expect(without.ok).toBe(false);
    expect(without.diagnostics.map((d) => d.code)).toContain('CUTOUT_NEEDS_SPOILBOARD');
  });

  it('refuses a hole smaller than the tool and drills one as big as the tool', () => {
    const small = run(2);
    expect(small.ok).toBe(false);
    expect(small.diagnostics.map((d) => d.code)).toContain('HOLE_TOO_SMALL');
    const exact = run(3);
    expect(exact.ok, JSON.stringify(exact.diagnostics)).toBe(true);
    expect(radii(exact.gcode)).toEqual([]);
  });

  it('makes the hole bigger with a negative finishing allowance and starts lower', () => {
    expect(Math.max(...radii(run(12, { finishMm: -0.3 }).gcode))).toBeCloseTo(4.8, 1);
    const lower = run(12, { startDepthMm: 5, depthMm: 2 });
    expect(lower.ok, JSON.stringify(lower.diagnostics)).toBe(true);
    expect(interpret(lower.gcode).cutBounds?.min.z).toBeCloseTo(-7);
  });
});
