/**
 * Manual contours (Estlcam: Hand, manuelle Konturerkennung). The operator clicks a start point;
 * while the pointer moves, the page suggests the way along the drawing from the last point to the
 * pointer. A left click takes the suggestion, a right click a straight line to the pointer.
 *
 * Estlcam's route search is time-limited and grows branches from both ends. Here a shortest path
 * search over the drawing's segments does the same job: the drawings of the CAM page have a few
 * thousand segments, and the search stops at five times the straight distance, as Estlcam's
 * fallback does.
 */

export type Pt = [number, number];

/** The drawing as a graph: points (merged when they coincide) and the segments between them. */
export interface TraceGraph {
  xs: Float64Array;
  ys: Float64Array;
  /** Neighbours of every point. */
  adj: number[][];
  /** Segments as point index pairs. */
  segs: [number, number][];
}

/** Where the pointer snaps: a drawing point, a point on a segment, or nowhere (free point). */
export type Snap =
  | { kind: 'node'; node: number; at: Pt }
  | { kind: 'edge'; seg: [number, number]; at: Pt };

const KEY_SCALE = 1000; // points closer than 0.001 mm are one point

/** Builds the graph of closed loops (last point equals first) and open lines. */
export function buildGraph(polylines: readonly (readonly Pt[])[]): TraceGraph {
  const ids = new Map<string, number>();
  const xs: number[] = [];
  const ys: number[] = [];
  const adj: number[][] = [];
  const segs: [number, number][] = [];
  const seen = new Set<string>();
  const id = ([x, y]: Pt) => {
    const key = `${Math.round(x * KEY_SCALE)},${Math.round(y * KEY_SCALE)}`;
    let i = ids.get(key);
    if (i === undefined) {
      i = xs.length;
      ids.set(key, i);
      xs.push(x);
      ys.push(y);
      adj.push([]);
    }
    return i;
  };
  for (const line of polylines) {
    for (let k = 1; k < line.length; k++) {
      const a = id(line[k - 1]!);
      const b = id(line[k]!);
      if (a === b) continue;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      segs.push([a, b]);
      adj[a]!.push(b);
      adj[b]!.push(a);
    }
  }
  // A line that ends on another segment (a T joint, common in DXF drawings) connects there: the
  // segment is split at that end.
  const ends = adj.flatMap((n, i) => (n.length === 1 ? [i] : []));
  for (const e of ends) {
    const p: Pt = [xs[e]!, ys[e]!];
    for (let k = 0; k < segs.length; k++) {
      const [a, b] = segs[k]!;
      if (a === e || b === e) continue;
      const pa: Pt = [xs[a]!, ys[a]!];
      const pb: Pt = [xs[b]!, ys[b]!];
      if (Math.min(pa[0], pb[0]) - 1e-3 > p[0] || Math.max(pa[0], pb[0]) + 1e-3 < p[0]) continue;
      if (Math.min(pa[1], pb[1]) - 1e-3 > p[1] || Math.max(pa[1], pb[1]) + 1e-3 < p[1]) continue;
      if (distToSeg(p, pa, pb) > 1e-3) continue;
      segs[k] = [a, e];
      segs.push([e, b]);
      adj[a] = adj[a]!.map((v) => (v === b ? e : v));
      adj[b] = adj[b]!.map((v) => (v === a ? e : v));
      adj[e]!.push(a, b);
      break;
    }
  }
  return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), adj, segs };
}

function distToSeg(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

const pt = (g: TraceGraph, i: number): Pt => [g.xs[i]!, g.ys[i]!];
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * The drawing point or segment point nearest to `p` within `tolMm`. Drawing points (corners,
 * ends) win over a segment within the same distance, so corners are easy to hit.
 */
export function snap(g: TraceGraph, p: Pt, tolMm: number): Snap | null {
  let best: Snap | null = null;
  let bestD = tolMm;
  for (let i = 0; i < g.xs.length; i++) {
    const d = Math.hypot(g.xs[i]! - p[0], g.ys[i]! - p[1]);
    if (d <= bestD) {
      bestD = d;
      best = { kind: 'node', node: i, at: pt(g, i) };
    }
  }
  if (best) return best;
  bestD = tolMm;
  for (const seg of g.segs) {
    const a = pt(g, seg[0]);
    const b = pt(g, seg[1]);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    const q: Pt = [a[0] + t * dx, a[1] + t * dy];
    const d = dist(p, q);
    if (d <= bestD) {
      bestD = d;
      best = { kind: 'edge', seg, at: [round(q[0]), round(q[1])] };
    }
  }
  return best;
}

const round = (v: number) => Math.round(v * 100) / 100;

/** Start points of a snap with their distance (a segment point reaches both ends). */
function ends(g: TraceGraph, s: Snap): [number, number][] {
  if (s.kind === 'node') return [[s.node, 0]];
  return s.seg.map((n) => [n, dist(s.at, pt(g, n))] as [number, number]);
}

/**
 * The way along the drawing from `from` to `to`: the points from `from` to `to`, both included,
 * or null when no way exists within five times the straight distance.
 */
export function route(g: TraceGraph, from: Snap, to: Snap): Pt[] | null {
  if (from.kind === 'node' && to.kind === 'node' && from.node === to.node) return null;
  // Both on one segment: straight along it.
  const sameSeg = (s: Snap, a: number, b: number) =>
    s.kind === 'edge' ? s.seg.includes(a) && s.seg.includes(b) : s.node === a || s.node === b;
  if (from.kind === 'edge' && sameSeg(to, from.seg[0], from.seg[1])) return [from.at, to.at];
  if (to.kind === 'edge' && sameSeg(from, to.seg[0], to.seg[1])) return [from.at, to.at];

  const limit = 5 * dist(from.at, to.at) + 1e-6;
  const n = g.xs.length;
  const d = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap = new Heap();
  for (const [node, cost] of ends(g, from)) {
    d[node] = cost;
    heap.push(cost, node);
  }
  const goal = new Map(ends(g, to));
  let best = Infinity;
  let bestNode = -1;
  while (heap.size) {
    const [cost, u] = heap.pop();
    if (cost > d[u]! || cost >= best || cost > limit) continue;
    const tail = goal.get(u);
    if (tail !== undefined && cost + tail < best) {
      best = cost + tail;
      bestNode = u;
    }
    const pu = pt(g, u);
    for (const v of g.adj[u]!) {
      const c = cost + dist(pu, pt(g, v));
      if (c < d[v]!) {
        d[v] = c;
        prev[v] = u;
        heap.push(c, v);
      }
    }
  }
  if (bestNode < 0 || best > limit) return null;
  const nodes: number[] = [];
  for (let u = bestNode; u >= 0; u = prev[u]!) nodes.push(u);
  nodes.reverse();
  const points: Pt[] = [from.at, ...nodes.map((u) => pt(g, u)), to.at];
  // A snap on a drawing point repeats it at the ends.
  return points.filter((p, i) => i === 0 || dist(p, points[i - 1]!) > 1e-6);
}

/** Binary min-heap of (cost, node). */
class Heap {
  private c: number[] = [];
  private v: number[] = [];
  get size() {
    return this.c.length;
  }
  push(cost: number, node: number) {
    const c = this.c;
    const v = this.v;
    let i = c.length;
    c.push(cost);
    v.push(node);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (c[p]! <= cost) break;
      c[i] = c[p]!;
      v[i] = v[p]!;
      i = p;
    }
    c[i] = cost;
    v[i] = node;
  }
  pop(): [number, number] {
    const c = this.c;
    const v = this.v;
    const top: [number, number] = [c[0]!, v[0]!];
    const lc = c.pop()!;
    const lv = v.pop()!;
    if (c.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= c.length) break;
        const r = l + 1;
        const m = r < c.length && c[r]! < c[l]! ? r : l;
        if (c[m]! >= lc) break;
        c[i] = c[m]!;
        v[i] = v[m]!;
        i = m;
      }
      c[i] = lc;
      v[i] = lv;
    }
    return top;
  }
}

/** True when `p` closes the contour that starts at `points[0]`. */
export function closes(points: readonly Pt[], p: Pt, tolMm: number) {
  return points.length >= 3 && dist(points[0]!, p) <= tolMm;
}

/** Twice the signed area: 0 means the points enclose nothing. */
export function enclosedArea(points: readonly Pt[]) {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}
