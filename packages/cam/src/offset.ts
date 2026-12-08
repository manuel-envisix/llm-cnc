import { ClipperLib } from './clipper.ts';
import type { Pt } from './contour.ts';

/** Clipper works in integers: 1 unit = 1 µm. */
const SCALE = 1000;
/** Largest deviation of rounded corners from the true arc. */
const ARC_TOLERANCE_MM = 0.01;

const toPath = (loop: Pt[]) =>
  loop.slice(0, -1).map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));

/**
 * Exact offset of one closed loop, as a tool path: `delta` > 0 grows the shape (tool outside its
 * edge), `delta` < 0 shrinks it (tool inside). Corners are rounded at the tool radius. The input
 * may have either orientation; output loops are counter-clockwise (Y up) and closed. An inward
 * offset can split a shape into several loops, or vanish when the tool does not fit.
 */
export function offsetLoop(loop: Pt[], delta: number): Pt[][] {
  let path = toPath(loop);
  if (ClipperLib.Clipper.Area(path) < 0) path = path.reverse();
  const co = new ClipperLib.ClipperOffset(2, ARC_TOLERANCE_MM * SCALE);
  co.AddPath(path, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out: { X: number; Y: number }[][] = [];
  co.Execute(out, delta * SCALE);
  return out
    .filter((p) => p.length >= 3 && ClipperLib.Clipper.Area(p) > 0)
    .map((p) => {
      const pts = p.map((q): Pt => [q.X / SCALE, q.Y / SCALE]);
      return [...pts, pts[0]!];
    });
}

/** Length of a closed or open polyline. */
export function pathLength(points: Pt[]): number {
  let s = 0;
  for (let i = 1; i < points.length; i++) {
    s += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  }
  return s;
}

/** The point at arc length `s` along a polyline. */
export function pointAtLength(points: Pt[], s: number): Pt {
  let rest = s;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (rest <= d && d > 0) {
      const t = rest / d;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    rest -= d;
  }
  return points[points.length - 1]!;
}

/** Arc length from the start of a closed loop to the point on it nearest to `p`. */
export function arcPositionOf(points: Pt[], p: Pt): number {
  let best = Infinity;
  let at = 0;
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const len = Math.hypot(bx - ax, by - ay);
    const t =
      len > 0
        ? Math.max(
            0,
            Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / (len * len)),
          )
        : 0;
    const d = Math.hypot(p[0] - (ax + (bx - ax) * t), p[1] - (ay + (by - ay) * t));
    if (d < best) [best, at] = [d, walked + t * len];
    walked += len;
  }
  return at;
}

/**
 * The closed loop turned to start at arc length `s` (Estlcam `Segment_Von_Bis` with equal start
 * and end): a point inside a segment becomes a new vertex. Near a vertex (0.001 mm) the loop
 * starts at that vertex.
 */
export function loopFrom(loop: Pt[], s: number): Pt[] {
  const total = pathLength(loop);
  if (loop.length < 4 || total <= 0) return loop;
  const at = ((s % total) + total) % total;
  let walked = 0;
  for (let i = 1; i < loop.length; i++) {
    const a = loop[i - 1]!;
    const b = loop[i]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (at <= walked + d) {
      const ring = loop.slice(0, -1);
      const rest = at - walked;
      if (rest < 1e-3) return turn(ring, i - 1);
      if (d - rest < 1e-3) return turn(ring, i % ring.length);
      const t = rest / d;
      const p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const turned = [p, ...ring.slice(i), ...ring.slice(0, i)];
      return [...turned, p];
    }
    walked += d;
  }
  return loop;
}

function turn(ring: Pt[], k: number): Pt[] {
  const turned = [...ring.slice(k), ...ring.slice(0, k)];
  return [...turned, turned[0]!];
}

/**
 * Depths of the passes down to `end` (Estlcam `Create_Z_Levels`): full steps while they reach no
 * deeper than `end`, then `end` itself unless the last full step lies within 0.01 mm of it, in
 * which case that step goes to `end`.
 */
export function depthLevels(step: number, end: number): number[] {
  const levels: number[] = [];
  if (step > 0)
    for (let d = step; d <= end + 1e-9 && levels.length < 10_000; d += step) levels.push(d);
  const last = levels[levels.length - 1];
  if (last === undefined || last < end - 0.01) levels.push(end);
  else levels[levels.length - 1] = end;
  return levels;
}

/** A loop is round if all its points lie within `tol` of one circle; returns that circle. */
export function asCircle(loop: Pt[], tol = 0.02): { cx: number; cy: number; r: number } | null {
  const pts = loop.slice(0, -1);
  if (pts.length < 8) return null;
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const radii = pts.map(([x, y]) => Math.hypot(x - cx, y - cy));
  const r = radii.reduce((a, v) => a + v, 0) / radii.length;
  return radii.every((v) => Math.abs(v - r) <= tol) ? { cx, cy, r } : null;
}
