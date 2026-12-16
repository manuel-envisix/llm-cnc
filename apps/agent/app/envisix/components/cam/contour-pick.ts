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

/** Reach of Drill: circles are taken from this far away, in screen pixels (Estlcam). */
export const DRILL_PICK_PX = 30;

/** The contour whose line is nearest `p`, within `tolMm`; null when none is that close. */
export function contourAt(
  shapes: readonly { index: number; loops: readonly (readonly Pt[])[] }[],
  p: Pt,
  tolMm: number,
  /** Only loops it accepts are taken (Drill: circles). */
  accept?: (loop: readonly Pt[]) => boolean,
): ContourHit | null {
  let hit: ContourHit | null = null;
  let best = tolMm;
  for (const s of shapes) {
    s.loops.forEach((loop, l) => {
      if (accept && !accept(loop)) return;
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

function inside(p: Pt, loop: readonly Pt[]): boolean {
  let c = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [xi, yi] = loop[i]!;
    const [xj, yj] = loop[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * Estlcam's Island on a selection: each selected object that lies inside no other selected
 * object becomes a pocket. With only the outer objects selected, every object with an
 * operation inside them becomes an island; when objects inside are selected too, only those
 * are islands and the rest of the area is cleared over.
 */
export function islandPlan(
  shapes: readonly { index: number; mode: string; loops: readonly (readonly Pt[])[] }[],
  selected: readonly number[],
): { pockets: number[]; islands: number[] } {
  const byIndex = new Map(shapes.map((s) => [s.index, s]));
  const within = (a: number, b: number) => {
    const inner = byIndex.get(a)?.loops[0];
    const outer = byIndex.get(b)?.loops[0];
    return !!inner?.length && !!outer?.length && a !== b && inner.every((p) => inside(p, outer));
  };
  const pockets = selected.filter((i) => !selected.some((j) => within(i, j)));
  const chosen = selected.filter((i) => !pockets.includes(i));
  const islands = chosen.length
    ? chosen
    : shapes
        .filter((s) => s.mode !== 'skip' && !pockets.includes(s.index))
        .filter((s) => pockets.some((o) => within(s.index, o)))
        .map((s) => s.index);
  return { pockets, islands };
}

/**
 * Estlcam's Island on a pocket that already has islands breaks it up again: the pocket and its
 * islands get back the operation they had before (`before`), or Hole when that is not known.
 * Returns null when no selected object is such a pocket, so Island makes a new one.
 */
export function dissolvePlan(
  shapes: readonly { index: number; mode: string; loops: readonly (readonly Pt[])[] }[],
  selected: readonly number[],
  before: Readonly<Record<number, string>> = {},
): { modes: Record<string, string>; select: number[] } | null {
  const byIndex = new Map(shapes.map((s) => [s.index, s]));
  const pockets = selected.filter((i) => byIndex.get(i)?.mode === 'pocket');
  const islandsIn = (o: number) => {
    const outer = byIndex.get(o)?.loops[0];
    return shapes
      .filter((s) => s.mode === 'island' && s.index !== o && outer?.length && s.loops[0]?.length)
      .filter((s) => s.loops[0]!.every((p) => inside(p, outer!)))
      .map((s) => s.index);
  };
  const groups = pockets.map((o) => [o, ...islandsIn(o)]).filter((g) => g.length > 1);
  if (!groups.length) return null;
  const select = [...new Set(groups.flat())];
  const modes = Object.fromEntries(select.map((i) => [String(i), before[i] ?? 'cutout']));
  return { modes, select };
}

/**
 * The point of a closed loop nearest `p`, moved off the line by `offset` (positive: away from
 * the inside of the loop). Places the tab dot on the tool path: outside a part, inside a hole.
 */
export function onLoop(p: Pt, loop: readonly Pt[], offset: number): { at: Pt; dist: number } {
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0] = loop[i]!;
    const [x1, y1] = loop[(i + 1) % loop.length]!;
    area += x0 * y1 - x1 * y0;
  }
  const ccw = area > 0;
  let best = { at: p, dist: Infinity };
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (!len) continue;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len)));
    const q: Pt = [a[0] + t * dx, a[1] + t * dy];
    // Outward normal: right of the direction for a counter-clockwise loop.
    const n: Pt = ccw ? [dy / len, -dx / len] : [-dy / len, dx / len];
    const at: Pt = [q[0] + n[0] * offset, q[1] + n[1] * offset];
    const dist = Math.hypot(p[0] - at[0], p[1] - at[1]);
    if (dist < best.dist) best = { at, dist };
  }
  return best;
}

/** Operations that take corner overcuts (Estlcam Freifräsen). */
export const OVERCUT_MODES: readonly string[] = ['part', 'part-open', 'cutout', 'pocket'];

/**
 * Where the tool centre reaches into an overcut corner: on the corner's bisector, one tool
 * radius `r` from it, on the side the tool cuts (outside the outer loop of a part, inside a
 * hole, a cut-out or a pocket). Null when `corner` is no corner of the loops.
 */
export function overcutMark(
  loops: readonly (readonly Pt[])[],
  mode: string,
  corner: Pt,
  r: number,
): Pt | null {
  const d = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  for (const [l, loop] of loops.entries()) {
    const closes = loop.length > 1 && d(loop[0]!, loop[loop.length - 1]!) < 1e-9;
    const ring = closes ? loop.slice(0, -1) : loop;
    const i = ring.findIndex((p) => d(p, corner) < 1e-3);
    if (i < 0 || ring.length < 3) continue;
    const a = ring[(i + ring.length - 1) % ring.length]!;
    const b = ring[(i + 1) % ring.length]!;
    const bx = (a[0] - corner[0]) / (d(a, corner) || 1) + (b[0] - corner[0]) / (d(b, corner) || 1);
    const by = (a[1] - corner[1]) / (d(a, corner) || 1) + (b[1] - corner[1]) / (d(b, corner) || 1);
    const len = Math.hypot(bx, by);
    if (len < 1e-9) return null;
    let ux = bx / len;
    let uy = by / len;
    const toolInside = l > 0 || (mode !== 'part' && mode !== 'part-open');
    const probe: Pt = [corner[0] + ux * 1e-3, corner[1] + uy * 1e-3];
    if (inside(probe, ring) !== toolInside) [ux, uy] = [-ux, -uy];
    return [corner[0] + ux * r, corner[1] + uy * r];
  }
  return null;
}
