import { describe, expect, it } from 'vitest';
import { squareGrid } from './grid';
import {
  mirrorLayout,
  movedLayout,
  snapDrag,
  scaleLayout,
  stampPlacement,
  tileCells,
  tileCopies,
  tilePitch,
  turnLayout,
  circleCopies,
  dragTurnDeg,
  type Placed,
  type Placement,
  type Pt,
} from './transform';

// The server's rule (packages/cam layoutGeometry): mirror x about the pivot, scale, turn, move.
function apply(q: Pt, pivot: Pt, p: Placement): Pt {
  const k = p.scale ?? 1;
  const u = (q[0] - pivot[0]) * (p.mirror ? -k : k);
  const v = (q[1] - pivot[1]) * k;
  const a = (p.rotateDeg * Math.PI) / 180;
  return [
    pivot[0] + u * Math.cos(a) - v * Math.sin(a) + p.dxMm,
    pivot[1] + u * Math.sin(a) + v * Math.cos(a) + p.dyMm,
  ];
}

// An L-shaped marker drawn at x 10..20, y 0..10: pivot (15, 5); the tip (20, 0) tells the
// orientation apart.
const pivot: Pt = [15, 5];
const tip: Pt = [20, 0];
const close = (a: Pt, b: Pt) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
};
const placed = (p: Placement): Placed => {
  const pts = ([[10, 0], [20, 0], [20, 10], [10, 10]] as Pt[]).map((q) => apply(q, pivot, p));
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  return {
    index: 0,
    pivot,
    bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
  };
};

describe('transforms of the selection', () => {
  it('mirrors a turned shape left to right about the selection centre', () => {
    const p: Placement = { dxMm: 5, dyMm: 0, rotateDeg: 30 };
    const s = placed(p);
    const before = apply(tip, pivot, p);
    const next = mirrorLayout([s], { '0': p }, 'h')['0']!;
    const cx = (s.bounds[0] + s.bounds[2]) / 2;
    close(apply(tip, pivot, next), [2 * cx - before[0], before[1]]);
    expect(next.mirror).toBe(true);
  });

  it('mirrors top to bottom and twice back to the start', () => {
    const p: Placement = { dxMm: 0, dyMm: 3, rotateDeg: 0 };
    const s = placed(p);
    const once = mirrorLayout([s], { '0': p }, 'v')['0']!;
    const cy = (s.bounds[1] + s.bounds[3]) / 2;
    const before = apply(tip, pivot, p);
    close(apply(tip, pivot, once), [before[0], 2 * cy - before[1]]);
    const twice = mirrorLayout([placed(once)], { '0': once }, 'v')['0']!;
    close(apply(tip, pivot, twice), before);
    expect(twice.mirror).toBeUndefined();
  });

  it('scales about the centre of the selection', () => {
    const a: Placed = { index: 0, pivot: [5, 5], bounds: [0, 0, 10, 10] };
    const b: Placed = { index: 1, pivot: [25, 5], bounds: [20, 0, 30, 10] };
    const next = scaleLayout([a, b], {}, 2);
    // Centre (15, 5): the pivots move to (−5, 5) and (35, 5).
    expect(next['0']).toEqual({ dxMm: -10, dyMm: 0, rotateDeg: 0, scale: 2 });
    expect(next['1']).toEqual({ dxMm: 10, dyMm: 0, rotateDeg: 0, scale: 2 });
  });

  it('stamps a mirrored copy centred on the pointer', () => {
    const p: Placement = { dxMm: 0, dyMm: 0, rotateDeg: 0 };
    const s = placed(p);
    const copy = stampPlacement(s, p, pivot, [100, 50], 90, true);
    // Mirrored, the tip sits at (10, 0) relative (−5, −5); turned 90°: (5, −5).
    close(apply(tip, pivot, copy), [105, 45]);
  });

  it('turns about the centre of the selection', () => {
    const p: Placement = { dxMm: 5, dyMm: 0, rotateDeg: 0 };
    const s = placed(p);
    const c: Pt = [(s.bounds[0] + s.bounds[2]) / 2, (s.bounds[1] + s.bounds[3]) / 2];
    const before = apply(tip, pivot, p);
    const next = turnLayout([s], { '0': p }, 90)['0']!;
    // 90° counter-clockwise about the centre: (x, y) → (−y, x) relative to it.
    close(apply(tip, pivot, next), [c[0] - (before[1] - c[1]), c[1] + (before[0] - c[0])]);
    expect(next.rotateDeg).toBe(90);
  });

  it('flips and turns about the reference point when one is set', () => {
    const p: Placement = { dxMm: 0, dyMm: 0, rotateDeg: 0 };
    const s = placed(p);
    const ref: Pt = [40, 0];
    const flipped = mirrorLayout([s], { '0': p }, 'h', ref)['0']!;
    close(apply(tip, pivot, flipped), [2 * ref[0] - tip[0], tip[1]]);
    const turned = turnLayout([s], { '0': p }, 180, ref)['0']!;
    close(apply(tip, pivot, turned), [2 * ref[0] - tip[0], 2 * ref[1] - tip[1]]);
  });

  it('turns by the angle a corner handle is dragged, in 15° steps when aligned', () => {
    // A corner at (10, 0) from the centre dragged up by 10: 45°.
    expect(dragTurnDeg([0, 0], [10, 0], [0, 10])).toBeCloseTo(45, 6);
    expect(dragTurnDeg([0, 0], [10, 0], [0, 2], 15)).toBe(15);
    expect(dragTurnDeg([0, 0], [10, 0], [0, -1], 15)).toBe(0);
  });

  it('tiles in a circle: each copy a step further clockwise about the centre', () => {
    const p: Placement = { dxMm: 0, dyMm: 0, rotateDeg: 0 };
    const s = placed(p);
    const c: Pt = [15, 25];
    const out = circleCopies([s], { '0': p }, [], 1, 4, 90, c)!;
    expect(out.copies).toEqual([0, 0, 0]);
    expect(out.added).toEqual([1, 2, 3]);
    // Clockwise by 90°: (x, y) → (y, −x) relative to the centre.
    const q = apply(tip, pivot, p);
    close(apply(tip, pivot, out.layout['1']!), [c[0] + (q[1] - c[1]), c[1] - (q[0] - c[0])]);
    expect(Math.abs(out.layout['2']!.rotateDeg)).toBe(180);
  });

  it('tiles the selection in columns and rows', () => {
    const s: Placed = { index: 0, bounds: [0, 0, 10, 20] };
    const t = tileCopies([s], {}, [], 1, 3, 2, 15, 25)!;
    expect(t.copies).toEqual([0, 0, 0, 0, 0]);
    expect(t.added).toEqual([1, 2, 3, 4, 5]);
    expect(t.layout['2']).toMatchObject({ dxMm: 30, dyMm: 0 });
    expect(t.layout['5']).toMatchObject({ dxMm: 30, dyMm: 25 });
    expect(tileCopies([s], {}, [], 1, 11, 10, 15, 25)).toBeNull();
    // Estlcam's default spacing: the drawing plus a tool diameter on each side plus 1 mm.
    expect(tilePitch([s], 3)).toEqual([17, 27]);
    expect(tileCells(2, 2, 16, 26)).toEqual([
      [16, 0],
      [0, 26],
      [16, 26],
    ]);
  });
});

describe('dragging the selection (Estlcam Schieben)', () => {
  const box: [number, number, number, number] = [0, 0, 20, 10];
  it('snaps the centre onto the centre mark when it comes near', () => {
    const r = snapDrag(box, [38.6, 19.2], [[50, 25]], 2);
    expect(r.delta).toEqual([40, 20]);
    expect(r.at).toEqual([50, 25]);
  });

  it('snaps a corner onto another object and stays free when nothing is near', () => {
    expect(snapDrag(box, [29.5, 0.3], [[50, 0]], 1).delta).toEqual([30, 0]);
    expect(snapDrag(box, [7.3, 3.1], [[50, 25]], 1)).toEqual({ delta: [7.3, 3.1], at: null });
  });

  it('puts the centre on the grid when no target is near', () => {
    expect(snapDrag(box, [7.3, 3.1], [], 1, squareGrid(1)).delta).toEqual([7, 3]);
  });

  it('moves every selected placement by the same distance', () => {
    expect(movedLayout([0, 2], { '2': { dxMm: 5, dyMm: 1, rotateDeg: 90 } }, [3, -1])).toEqual({
      '0': { dxMm: 3, dyMm: -1, rotateDeg: 0 },
      '2': { dxMm: 8, dyMm: 0, rotateDeg: 90 },
    });
  });
});
