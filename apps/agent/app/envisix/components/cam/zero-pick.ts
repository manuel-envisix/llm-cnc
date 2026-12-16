import { NO_GRID, gridOn, gridPoint, type Grid } from '@/envisix/components/cam/grid';

/**
 * Picking a point for the zero, as Estlcam's point functions do it (Punktsammelfunktionen):
 * - Automatic snaps to distinctive points of the drawing: corners, the ends of lines and arcs,
 *   circle centres, and the grid; Ctrl turns snapping off.
 * - Intersection of 2 lines: the crossing of two clicked straight lines, both extended.
 * - Circle centre: the centre of the circle through three clicked points.
 * Observed in Estlcam 12 with the lab in `scripts/estlcam-lab`.
 */

export type Pt = [number, number];

/** A straight line of the drawing, from one point to the next. */
export type Segment = readonly [Pt, Pt];

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Points within this share of the mean radius count as one circle. */
const ROUND = 0.01;
/** A turn of more than this many degrees at a point makes it a corner. */
const CORNER_DEG = 20;
/** Neighbouring segments whose lengths differ by more than this factor meet at a joint. */
const JOINT = 3;

/** Centre and radius when every point of the closed loop lies on one circle, else null. */
export function circleOf(loop: readonly Pt[]): { centre: Pt; radius: number } | null {
  const pts = closedPoints(loop);
  if (pts.length < 8) return null;
  // The middle of the bounds: the points of a drawn circle are not always evenly spaced.
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const radii = pts.map((p) => dist(p, [cx, cy]));
  const radius = radii.reduce((a, r) => a + r, 0) / radii.length;
  if (radius <= 0 || radii.some((r) => Math.abs(r - radius) > ROUND * radius)) return null;
  return { centre: [cx, cy], radius };
}

/** The loop without its closing point. */
function closedPoints(loop: readonly Pt[]): Pt[] {
  // Without repeated points: loops can end on their first point more than once.
  const out: Pt[] = [];
  for (const p of loop) if (!out.length || dist(out[out.length - 1]!, p) >= 1e-6) out.push(p);
  while (out.length > 1 && dist(out[0]!, out[out.length - 1]!) < 1e-6) out.pop();
  return out;
}

/**
 * Distinctive points of a drawing: circle centres, corners, the points where a straight line
 * meets an arc, and the ends of open lines. Points along an arc are left out; the drawing gives
 * arcs as many short lines, Estlcam keeps them as arcs and marks only their ends.
 */
export function distinctivePoints(
  loops: readonly (readonly Pt[])[],
  lines: readonly (readonly Pt[])[] = [],
): Pt[] {
  const out: Pt[] = [];
  for (const loop of loops) {
    const circle = circleOf(loop);
    if (circle) {
      out.push(circle.centre);
      continue;
    }
    const pts = closedPoints(loop);
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n]!;
      const p = pts[i]!;
      const next = pts[(i + 1) % n]!;
      if (marks(prev, p, next)) out.push(p);
    }
  }
  for (const line of lines) {
    if (line.length < 2) continue;
    out.push(line[0]!, line[line.length - 1]!);
    for (let i = 1; i < line.length - 1; i++) {
      if (marks(line[i - 1]!, line[i]!, line[i + 1]!)) out.push(line[i]!);
    }
  }
  return out;
}

/** True when the drawing turns sharply at `p` or changes from a long line to short arc steps. */
function marks(prev: Pt, p: Pt, next: Pt) {
  const a = dist(prev, p);
  const b = dist(p, next);
  if (a < 1e-9 || b < 1e-9) return false;
  const turn = Math.abs(
    ((Math.atan2(next[1] - p[1], next[0] - p[0]) - Math.atan2(p[1] - prev[1], p[0] - prev[0])) *
      180) /
      Math.PI,
  );
  const deg = turn > 180 ? 360 - turn : turn;
  return deg > CORNER_DEG || Math.max(a, b) / Math.min(a, b) > JOINT;
}

/** The nearest point of `points` within `tolMm` of `p`, else the grid point, else `p`. */
export function snapPoint(
  points: readonly Pt[],
  p: Pt,
  tolMm: number,
  grid: Grid = NO_GRID,
): { at: Pt; kind: 'point' | 'grid' | 'free' } {
  let best: Pt | null = null;
  let bestD = tolMm;
  for (const q of points) {
    const d = dist(p, q);
    if (d <= bestD) {
      bestD = d;
      best = q;
    }
  }
  if (best) return { at: best, kind: 'point' };
  if (gridOn(grid)) return { at: gridPoint(p, grid), kind: 'grid' };
  return { at: p, kind: 'free' };
}

/**
 * The straight segment of the drawing nearest to `p` within `tolMm`, merged with its neighbours
 * that run on in the same direction, so a line split into pieces counts as one line.
 */
export function lineAt(
  polylines: readonly (readonly Pt[])[],
  p: Pt,
  tolMm: number,
): Segment | null {
  let best: { poly: readonly Pt[]; i: number } | null = null;
  let bestD = tolMm;
  for (const poly of polylines) {
    for (let i = 1; i < poly.length; i++) {
      const d = distToSegment(p, poly[i - 1]!, poly[i]!);
      if (d <= bestD) {
        bestD = d;
        best = { poly, i };
      }
    }
  }
  if (!best) return null;
  const { poly, i } = best;
  let a = i - 1;
  let b = i;
  const dir = unit(poly[a]!, poly[b]!);
  while (a > 0 && aligned(unit(poly[a - 1]!, poly[a]!), dir)) a--;
  while (b < poly.length - 1 && aligned(unit(poly[b]!, poly[b + 1]!), dir)) b++;
  return [poly[a]!, poly[b]!];
}

function unit(a: Pt, b: Pt): Pt {
  const l = dist(a, b) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

const aligned = (u: Pt, v: Pt) => u[0] * v[0] + u[1] * v[1] > 0.9999;

function distToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Where the two lines cross when both are extended; null for parallel lines. */
export function intersection(l1: Segment, l2: Segment): Pt | null {
  const [[x1, y1], [x2, y2]] = l1;
  const [[x3, y3], [x4, y4]] = l2;
  const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  const scale = dist(l1[0], l1[1]) * dist(l2[0], l2[1]);
  if (!scale || Math.abs(den) < 1e-9 * scale) return null;
  const a = x1 * y2 - y1 * x2;
  const b = x3 * y4 - y3 * x4;
  return [(a * (x3 - x4) - (x1 - x2) * b) / den, (a * (y3 - y4) - (y1 - y2) * b) / den];
}

/** Centre and radius of the circle through three points; null when they lie on one line. */
export function circleThrough(a: Pt, b: Pt, c: Pt): { centre: Pt; radius: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const scale = Math.max(dist(a, b), dist(b, c), dist(a, c)) ** 2;
  if (!scale || Math.abs(d) < 1e-9 * scale) return null;
  const sa = a[0] ** 2 + a[1] ** 2;
  const sb = b[0] ** 2 + b[1] ** 2;
  const sc = c[0] ** 2 + c[1] ** 2;
  const centre: Pt = [
    (sa * (b[1] - c[1]) + sb * (c[1] - a[1]) + sc * (a[1] - b[1])) / d,
    (sa * (c[0] - b[0]) + sb * (a[0] - c[0]) + sc * (b[0] - a[0])) / d,
  ];
  return { centre, radius: dist(centre, a) };
}

/** Margins as update_artwork takes them (Estlcam Nullpunkt → Margin). */
export interface ZeroMargin {
  leftMm?: number;
  rightMm?: number;
  frontMm?: number;
  backMm?: number;
  centreLine?: boolean;
}

/**
 * Reads Estlcam's margin text: a number sets the left and front margin; L, R, F and B with a
 * number set one edge each ("R5 F10"); C measures to the toolpath centre line ("C 5+25/2+1").
 * Numbers may be formulas, worked out by `calc`. Null when the text cannot be read.
 */
export function parseMargin(
  text: string,
  calc: (expr: string) => number | null,
): ZeroMargin | null {
  let rest = text.trim().toUpperCase().replace(/,/g, '.');
  if (!rest) return null;
  const out: ZeroMargin = {};
  if (/^C(?![A-Z])/.test(rest)) {
    out.centreLine = true;
    rest = rest.slice(1).trim();
  }
  const parts = [...rest.matchAll(/([LRFB])\s*([^LRFB]+)/g)];
  if (!parts.length) {
    const v = calc(rest);
    if (v === null || !(v >= 0)) return null;
    return { ...out, leftMm: v, frontMm: v };
  }
  if (parts.map((m) => m[0]).join('').replace(/\s/g, '') !== rest.replace(/\s/g, '')) return null;
  const key = { L: 'leftMm', R: 'rightMm', F: 'frontMm', B: 'backMm' } as const;
  for (const m of parts) {
    const v = calc(m[2]!.trim());
    if (v === null || !(v >= 0)) return null;
    out[key[m[1] as keyof typeof key]] = v;
  }
  return out;
}
