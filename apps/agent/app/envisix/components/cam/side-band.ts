import type { EngraveSide } from '@/envisix/components/artwork/model';

type Pt = [number, number];

/**
 * A line or contour moved sideways by `d` mm, left of its drawn direction for d > 0 and right for
 * d < 0. Corners meet where the moved segments cross; for the band on the drawing only, the CAM
 * computes the real toolpath.
 */
export function shifted(points: readonly Pt[], d: number, closed = false): Pt[] {
  const pts = points.filter(
    (p, i) => i === 0 || Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]) > 1e-9,
  );
  if (closed && pts.length > 1) {
    const [a, b] = [pts[0]!, pts[pts.length - 1]!];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) pts.pop();
  }
  if (pts.length < 2 || d === 0) return [...points];
  const n = pts.length;
  const segs = closed ? n : n - 1;
  const dirs = Array.from({ length: segs }, (_, i) => {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as const;
  });
  const move = (p: Pt, dir: readonly [number, number]): Pt => [p[0] - dir[1] * d, p[1] + dir[0] * d];
  const corner = (i: number): Pt => {
    const v = pts[i]!;
    const a = dirs[(i - 1 + segs) % segs]!;
    const b = dirs[i % segs]!;
    const cross = a[0] * b[1] - a[1] * b[0];
    const endA = move(v, a);
    if (Math.abs(cross) < 1e-9) return endA;
    const startB = move(v, b);
    const t = ((startB[0] - endA[0]) * b[1] - (startB[1] - endA[1]) * b[0]) / cross;
    // Very sharp outside corners would shoot far out: keep the band near the corner there.
    if (Math.abs(t) > Math.abs(d) * 4) return endA;
    return [endA[0] + a[0] * t, endA[1] + a[1] * t];
  };
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && i === 0) out.push(move(pts[0]!, dirs[0]!));
    else if (!closed && i === n - 1) out.push(move(pts[n - 1]!, dirs[segs - 1]!));
    else out.push(corner(i));
  }
  if (closed) out.push(out[0]!);
  return out;
}

/** The centre of the groove: on the line, or half the groove to its right or left. */
export function grooveCentre(points: readonly Pt[], side: EngraveSide | undefined, groove: number, closed = false) {
  if (!side || side === 'centre') return [...points];
  return shifted(points, side === 'left' ? groove / 2 : -groove / 2, closed);
}

/**
 * The side a click gives an open line, seen in its drawn direction. Estlcam reads right and left
 * from the end nearest to the click, so a click near the last point swaps them.
 */
export function sideFromClick(
  line: readonly Pt[],
  at: Pt,
  side: EngraveSide,
): EngraveSide {
  if (side === 'centre' || line.length < 2) return side;
  const first = line[0]!;
  const last = line[line.length - 1]!;
  const fromEnd =
    Math.hypot(last[0] - at[0], last[1] - at[1]) < Math.hypot(first[0] - at[0], first[1] - at[1]);
  return fromEnd ? (side === 'right' ? 'left' : 'right') : side;
}

/**
 * Width of the groove a tool leaves at a depth: its diameter, or for a V-bit the width at that
 * depth, up to its diameter (Estlcam draws V-bit engravings that wide).
 */
export function grooveWidth(
  tool: { type?: string; diameterMm: number; angleDeg?: number | null; tipDiameterMm?: number | null },
  depthMm: number | null | undefined,
): number {
  if (tool.type !== 'v-bit' || !tool.angleDeg) return tool.diameterMm;
  const k = Math.tan(((tool.angleDeg / 2) * Math.PI) / 180);
  return Math.min(tool.diameterMm, (tool.tipDiameterMm ?? 0) + 2 * (depthMm ?? 0) * k);
}

/**
 * The chamfer band (Estlcam: a semitransparent grey mark) of one contour: half its width into the
 * material, to be drawn as wide as the chamfer. The material is inside the outline of a part and
 * outside its holes; outside a hole, cutout or pocket.
 */
export function chamferBand(loop: readonly Pt[], index: number, part: boolean, widthMm: number) {
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i]!;
    const q = loop[(i + 1) % loop.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  }
  const materialInside = part === (index === 0);
  // Left of a counter-clockwise loop is its inside.
  const inward = area > 0 ? widthMm / 2 : -widthMm / 2;
  return shifted(loop, materialInside ? inward : -inward, true);
}

/** The depth at which a V-bit cuts `widthMm` wide (Estlcam: Width of a carve); null for other tools. */
export function depthForWidth(
  tool: { type?: string; diameterMm: number; angleDeg?: number | null; tipDiameterMm?: number | null },
  widthMm: number,
): number | null {
  if (tool.type !== 'v-bit' || !tool.angleDeg) return null;
  const k = Math.tan(((tool.angleDeg / 2) * Math.PI) / 180);
  return Math.max(0, (Math.min(widthMm, tool.diameterMm) - (tool.tipDiameterMm ?? 0)) / (2 * k));
}
