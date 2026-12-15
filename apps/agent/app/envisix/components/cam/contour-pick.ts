// Contour picking as in Estlcam's Auto mode (checked in the Estlcam lab): the contour whose line
// is nearest the pointer lights up and takes the click. The pointer inside the material between
// two contours picks nothing, and the outer outline and each hole of a shape are picked apart.

export type Pt = [number, number];

export interface ContourHit {
  /** Shape index. */
  shape: number;
  /** Loop of the shape: 0 is the outer outline, 1 and up are the holes. */
  loop: number;
}

function distToSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Distance from a point to a closed loop's line. */
export function distToLoop(p: Pt, loop: readonly Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
    best = Math.min(best, distToSegment(p, a, b));
  }
  return best;
}

/** The contour whose line is nearest `p`, within `tolMm`; null when none is that close. */
export function contourAt(
  shapes: readonly { index: number; loops: readonly (readonly Pt[])[] }[],
  p: Pt,
  tolMm: number,
): ContourHit | null {
  let hit: ContourHit | null = null;
  let best = tolMm;
  for (const s of shapes) {
    s.loops.forEach((loop, l) => {
      const [x0, y0, x1, y1] = bounds(loop);
      if (p[0] < x0 - best || p[0] > x1 + best || p[1] < y0 - best || p[1] > y1 + best) return;
      const d = distToLoop(p, loop);
      if (d <= best) {
        best = d;
        hit = { shape: s.index, loop: l };
      }
    });
  }
  return hit;
}

function bounds(loop: readonly Pt[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of loop) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}
