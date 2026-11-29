export const AXES = ['X', 'Y', 'Z'] as const;
export type Axis = (typeof AXES)[number];

/** A point or vector in millimetres. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Bounds3 {
  min: Vec3;
  max: Vec3;
}

export const axisKey = (axis: Axis): keyof Vec3 => axis.toLowerCase() as keyof Vec3;

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
