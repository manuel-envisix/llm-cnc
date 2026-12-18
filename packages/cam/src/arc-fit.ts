/**
 * Turns runs of short straight G1 moves that lie on one circle back into G2 or G3 arcs, as
 * Estlcam writes the rounded corners of an offset path. Only moves in X and Y count; anything
 * with Z, a feed change inside the run or another command ends a run. The arc ends where the
 * run ends, so the cut is the same within `tolerance`.
 */

type Pt = [number, number];

/** How far a chord may lie inside its circle (mm). */
const SAGITTA = 0.01;

const NUM = '(-?\\d+(?:\\.\\d+)?)';
const PLAIN = new RegExp(`^G1 X${NUM} Y${NUM}(?: F${NUM})?$`);
const WORDS = /([GXYZIJF])(-?\d+(?:\.\d+)?)/g;

const fmt = (v: number) => {
  const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};

/** Circle through three points, or null when they are on a line. */
function circle3(a: Pt, b: Pt, c: Pt): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = a[0] ** 2 + a[1] ** 2;
  const b2 = b[0] ** 2 + b[1] ** 2;
  const c2 = c[0] ** 2 + c[1] ** 2;
  const cx = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const cy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { cx, cy, r: Math.hypot(a[0] - cx, a[1] - cy) };
}

const turn = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);

/**
 * Can pts[i..j] be cut as one arc? Every point must lie on the circle through the first, the
 * middle and the last point, the path must turn the same way throughout and sweep at most 180°.
 */
function arcOf(pts: Pt[], i: number, j: number, tolerance: number) {
  const mid = Math.floor((i + j) / 2);
  const circ = circle3(pts[i]!, pts[mid]!, pts[j]!);
  if (!circ || circ.r > 5000 || circ.r < 0.05) return null;
  const sign = Math.sign(turn(pts[i]!, pts[mid]!, pts[j]!));
  if (sign === 0) return null;
  for (let k = i; k <= j; k++) {
    const p = pts[k]!;
    if (Math.abs(Math.hypot(p[0] - circ.cx, p[1] - circ.cy) - circ.r) > tolerance) return null;
    if (k > i && k < j && Math.sign(turn(pts[k - 1]!, p, pts[k + 1]!)) !== sign) return null;
  }
  // The sweep must stay within a half circle.
  let total = 0;
  for (let k = i + 1; k <= j; k++) {
    const a0 = Math.atan2(pts[k - 1]![1] - circ.cy, pts[k - 1]![0] - circ.cx);
    const a1 = Math.atan2(pts[k]![1] - circ.cy, pts[k]![0] - circ.cx);
    let d = a1 - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.sign(d) !== sign) return null;
    // The chords must hug the circle: a polygon with its corners on a circle is not an arc.
    if (circ.r * (1 - Math.cos(Math.abs(d) / 2)) > SAGITTA) return null;
    total += Math.abs(d);
  }
  if (total > Math.PI + 1e-9) return null;
  return { ...circ, ccw: sign > 0 };
}

/**
 * The lines from index `from` on, with arcs fitted. The position before them comes from the
 * lines before `from`.
 */
export function fitArcs(lines: string[], from = 0, tolerance = 0.003, minChords = 3): string[] {
  const out: string[] = [];
  let x = 0;
  let y = 0;
  let k = 0;
  const track = (line: string) => {
    if (!/^G[0-3] /.test(line)) return;
    for (const m of line.matchAll(WORDS)) {
      if (m[1] === 'X') x = Number(m[2]);
      else if (m[1] === 'Y') y = Number(m[2]);
    }
  };
  for (; k < from; k++) track(lines[k]!);
  while (k < lines.length) {
    const line = lines[k]!;
    if (!PLAIN.test(line)) {
      track(line);
      out.push(line);
      k++;
      continue;
    }
    // A run of plain XY moves; a feed word may only sit on its first line.
    const run: { line: string; to: Pt }[] = [];
    let m = k;
    while (m < lines.length) {
      const hit = PLAIN.exec(lines[m]!);
      if (!hit || (m > k && hit[3] !== undefined)) break;
      run.push({ line: lines[m]!, to: [Number(hit[1]), Number(hit[2])] });
      m++;
    }
    const pts: Pt[] = [[x, y], ...run.map((r) => r.to)];
    const feed = PLAIN.exec(run[0]!.line)![3];
    let i = 0;
    let first = true;
    while (i < pts.length - 1) {
      let best: { j: number; arc: NonNullable<ReturnType<typeof arcOf>> } | null = null;
      for (let j = i + minChords; j < pts.length; j++) {
        const arc = arcOf(pts, i, j, tolerance);
        if (!arc) break;
        best = { j, arc };
      }
      if (best) {
        const a = pts[i]!;
        const b = pts[best.j]!;
        const f = first && feed !== undefined ? ` F${feed}` : '';
        out.push(
          `${best.arc.ccw ? 'G3' : 'G2'} X${fmt(b[0])} Y${fmt(b[1])} I${fmt(best.arc.cx - a[0])} J${fmt(best.arc.cy - a[1])}${f}`,
        );
        i = best.j;
      } else {
        const f = first && feed !== undefined ? ` F${feed}` : '';
        const b = pts[i + 1]!;
        out.push(`G1 X${fmt(b[0])} Y${fmt(b[1])}${f}`);
        i++;
      }
      first = false;
    }
    [x, y] = pts[pts.length - 1]!;
    k = m;
  }
  return out;
}
