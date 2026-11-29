/** Iso-contour extraction and polyline helpers shared by image tracing and artwork toolpaths. */
export type Pt = [number, number];

/**
 * Closed iso-contours of a scalar grid field (marching squares with linear interpolation).
 * Grid point (i, j) has coordinate (i, j). The outermost ring of the field must lie below `iso` so
 * that every contour closes. Contours are oriented consistently (the region >= iso on one side).
 */
export function isoContours(field: Float32Array, w: number, h: number, iso: number): Pt[][] {
  return isoContoursMulti(field, w, h, [iso])[0]!;
}

/**
 * Contours for several levels in one pass over the grid: each cell is visited once and handed to
 * the levels its corner values span (sorted `levels` ascending). Result is indexed like `levels`.
 */
export function isoContoursMulti(
  field: Float32Array,
  w: number,
  h: number,
  levels: readonly number[],
): Pt[][][] {
  const states = levels.map(() => ({
    point: new Map<number, Pt>(),
    next: new Map<number, number>(),
  }));
  const vertical = w * h;
  const v = [0, 0, 0, 0];
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const idx = j * w + i;
      v[0] = field[idx]!;
      v[1] = field[idx + 1]!;
      v[2] = field[idx + w + 1]!;
      v[3] = field[idx + w]!;
      const lo = Math.min(v[0], v[1], v[2], v[3]);
      const hi = Math.max(v[0], v[1], v[2], v[3]);
      if (lo === hi) continue;
      // Levels with lo < level <= hi cross this cell (a corner is inside when value >= level).
      let l = lowerBound(levels, lo);
      if (l < levels.length && levels[l]! <= lo) l++;
      for (; l < levels.length && levels[l]! <= hi; l++) {
        const iso = levels[l]!;
        const mask =
          (v[0] >= iso ? 1 : 0) |
          (v[1] >= iso ? 2 : 0) |
          (v[2] >= iso ? 4 : 0) |
          (v[3] >= iso ? 8 : 0);
        let pairs = CASES[mask]!;
        if (mask === 5 || mask === 10) {
          const centreInside = (v[0] + v[1] + v[2] + v[3]) / 4 >= iso;
          pairs = SADDLES[mask]![centreInside ? 1 : 0]!;
        }
        const state = states[l]!;
        for (let p = 0; p < pairs.length; p += 2) {
          const from = edgePoint(state.point, pairs[p]!, i, j, idx, w, vertical, v, iso);
          const to = edgePoint(state.point, pairs[p + 1]!, i, j, idx, w, vertical, v, iso);
          state.next.set(from, to);
        }
      }
    }
  }

  return states.map(({ point, next }) => {
    const loops: Pt[][] = [];
    const visited = new Set<number>();
    for (const start of next.keys()) {
      if (visited.has(start)) continue;
      const loop: Pt[] = [];
      let current: number | undefined = start;
      while (current !== undefined && !visited.has(current)) {
        visited.add(current);
        loop.push(point.get(current)!);
        current = next.get(current);
      }
      if (current === start && loop.length >= 3) loops.push(loop);
    }
    return loops;
  });
}

// Cell corners 0..3: (i,j), (i+1,j), (i+1,j+1), (i,j+1). Edges 0..3: top, right, bottom, left;
// edge e joins corners EDGE[e]. Corner k lies between edges k-1 (before) and k (after).
const EDGE: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [3, 2],
  [0, 3],
];
const CORNER_XY: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/** Edge pairs (from, to) per corner mask, oriented so the inside lies right of the direction. */
function segmentsFor(mask: number, centreInside: boolean): number[] {
  const ins = [0, 1, 2, 3].map((k) => (mask & (1 << k)) !== 0);
  const count = ins.filter(Boolean).length;
  if (count === 0 || count === 4) return [];
  const cut = (k: number) => {
    const before = (k + 3) % 4;
    const after = k;
    return ins[k] ? [before, after] : [after, before];
  };
  if (count === 2 && ins[0] === ins[2]) {
    return [0, 1, 2, 3].filter((k) => ins[k] !== centreInside).flatMap(cut);
  }
  if (count === 1 || count === 3) return cut(ins.findIndex((x) => x === (count === 1)));
  const p = ins[0] && ins[3] ? 3 : ins.findIndex(Boolean);
  return [(p + 3) % 4, (p + 1) % 4];
}
const CASES: readonly number[][] = Array.from({ length: 16 }, (_, m) => segmentsFor(m, false));
const SADDLES: Record<number, [number[], number[]]> = {
  5: [segmentsFor(5, false), segmentsFor(5, true)],
  10: [segmentsFor(10, false), segmentsFor(10, true)],
};

function edgePoint(
  points: Map<number, Pt>,
  edge: number,
  i: number,
  j: number,
  idx: number,
  w: number,
  vertical: number,
  v: number[],
  iso: number,
): number {
  const id =
    edge === 0 ? idx : edge === 1 ? vertical + idx + 1 : edge === 2 ? idx + w : vertical + idx;
  if (!points.has(id)) {
    const [a, b] = EDGE[edge]!;
    const va = v[a]!;
    const vb = v[b]!;
    const t = va === vb ? 0.5 : (iso - va) / (vb - va);
    const pa = CORNER_XY[a]!;
    const pb = CORNER_XY[b]!;
    points.set(id, [i + pa[0] + (pb[0] - pa[0]) * t, j + pa[1] + (pb[1] - pa[1]) * t]);
  }
  return id;
}

/** First index whose level is >= value. */
function lowerBound(levels: readonly number[], value: number): number {
  let a = 0;
  let b = levels.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (levels[m]! < value) a = m + 1;
    else b = m;
  }
  return a;
}

export function signedArea(loop: Pt[]): number {
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0] = loop[i]!;
    const [x1, y1] = loop[(i + 1) % loop.length]!;
    area += x0 * y1 - x1 * y0;
  }
  return area / 2;
}

/** Ramer–Douglas–Peucker for a closed loop, split at the two mutually farthest-apart points. */
export function simplifyClosed(loop: Pt[], tolerance: number): Pt[] {
  if (loop.length <= 4) return loop;
  let far = 0;
  let best = -1;
  for (let i = 1; i < loop.length; i++) {
    const d = dist2(loop[0]!, loop[i]!);
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const a = simplifyOpen(loop.slice(0, far + 1), tolerance);
  const b = simplifyOpen([...loop.slice(far), loop[0]!], tolerance);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

function simplifyOpen(points: Pt[], tolerance: number): Pt[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let index = -1;
    let max = tolerance * tolerance;
    for (let i = s + 1; i < e; i++) {
      const d = segmentDist2(points[i]!, points[s]!, points[e]!);
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (index >= 0) {
      keep[index] = 1;
      stack.push([s, index], [index, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const dist2 = (a: Pt, b: Pt) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

function segmentDist2(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t =
    len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return dist2(p, [a[0] + t * dx, a[1] + t * dy]);
}
