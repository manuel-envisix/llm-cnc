import type { Vec3 } from '@envisix/shared';
import type { Plane } from './types.ts';

type Key = keyof Vec3;
type PlaneAxes = { a0: Key; a1: Key; linear: Key; o0: 'i' | 'j' | 'k'; o1: 'i' | 'j' | 'k' };

/** Axis assignment per plane, following GRBL's gc_execute_line. */
export const PLANE_AXES: Record<Plane, PlaneAxes> = {
  G17: { a0: 'x', a1: 'y', linear: 'z', o0: 'i', o1: 'j' },
  G18: { a0: 'z', a1: 'x', linear: 'y', o0: 'k', o1: 'i' },
  G19: { a0: 'y', a1: 'z', linear: 'x', o0: 'j', o1: 'k' },
};

const ANGULAR_EPSILON = 5e-7; // GRBL ARC_ANGULAR_TRAVEL_EPSILON

export interface ArcRequest {
  start: Vec3;
  end: Vec3;
  plane: Plane;
  clockwise: boolean;
  /** Center offsets relative to start (IJK form), already in mm. */
  offsets?: { i?: number; j?: number; k?: number };
  /** Radius form (R word), mm. Negative selects the arc > 180°. */
  radius?: number;
  toleranceMm: number;
}

export type ArcResult =
  { ok: true; points: Vec3[]; radius: number; sweepRad: number } | { ok: false; error: string };

/** Validates an arc like GRBL does and linearizes it. Points exclude start and include end. */
export function linearizeArc(req: ArcRequest): ArcResult {
  const { a0, a1, linear, o0, o1 } = PLANE_AXES[req.plane];
  const { start, end } = req;
  let off0: number;
  let off1: number;
  let radius: number;

  if (req.radius !== undefined) {
    const x = end[a0] - start[a0];
    const y = end[a1] - start[a1];
    if (x === 0 && y === 0) return { ok: false, error: 'Radius arc with identical start and end' };
    let r = req.radius;
    let h = 4 * r * r - x * x - y * y;
    if (h < 0) return { ok: false, error: 'Arc radius too small for end point' };
    h = -Math.sqrt(h) / Math.hypot(x, y);
    if (!req.clockwise) h = -h;
    if (r < 0) {
      h = -h;
      r = -r;
    }
    off0 = 0.5 * (x - y * h);
    off1 = 0.5 * (y + x * h);
    radius = r;
  } else {
    const offs = req.offsets ?? {};
    const v0 = offs[o0];
    const v1 = offs[o1];
    if (v0 === undefined && v1 === undefined) {
      return { ok: false, error: 'Arc requires I/J/K offsets in the active plane or R' };
    }
    off0 = v0 ?? 0;
    off1 = v1 ?? 0;
    radius = Math.hypot(off0, off1);
    const c0 = start[a0] + off0;
    const c1 = start[a1] + off1;
    const endRadius = Math.hypot(end[a0] - c0, end[a1] - c1);
    const delta = Math.abs(endRadius - radius);
    if (delta > 0.005 && (delta > 0.5 || delta > 0.001 * endRadius)) {
      return {
        ok: false,
        error: `Arc end point is not on the arc (radius differs by ${delta.toFixed(4)} mm)`,
      };
    }
  }
  if (radius <= 0) return { ok: false, error: 'Arc radius is zero' };

  const c0 = start[a0] + off0;
  const c1 = start[a1] + off1;
  const r0 = -off0;
  const r1 = -off1;
  const rt0 = end[a0] - c0;
  const rt1 = end[a1] - c1;
  let sweep = Math.atan2(r0 * rt1 - r1 * rt0, r0 * rt0 + r1 * rt1);
  if (req.clockwise) {
    if (sweep >= -ANGULAR_EPSILON) sweep -= 2 * Math.PI;
  } else if (sweep <= ANGULAR_EPSILON) {
    sweep += 2 * Math.PI;
  }

  const tol = Math.min(req.toleranceMm, radius);
  const n = Math.max(
    1,
    Math.ceil((Math.abs(sweep) * radius) / Math.sqrt(tol * (2 * radius - tol))),
  );
  const startAngle = Math.atan2(r1, r0);
  const points: Vec3[] = [];
  for (let k = 1; k < n; k++) {
    const t = k / n;
    const angle = startAngle + sweep * t;
    const p = { x: 0, y: 0, z: 0 };
    p[a0] = c0 + radius * Math.cos(angle);
    p[a1] = c1 + radius * Math.sin(angle);
    p[linear] = start[linear] + (end[linear] - start[linear]) * t;
    points.push(p);
  }
  points.push({ ...end });
  return { ok: true, points, radius, sweepRad: sweep };
}
