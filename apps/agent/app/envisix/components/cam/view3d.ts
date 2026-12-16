/**
 * The preview turned in 3D (Estlcam: four arrows and a turn button rotate the preview). Moves are
 * the side view's segments, stride 8: kind (0 rapid, 1 feed), from x y z, to x y z, line.
 * `turnDeg` turns about Z, `tiltDeg` tilts from the top view (0) towards the front (90). An
 * orthographic projection; screen Y grows downwards as in SVG.
 */
export interface Projected {
  cut: string;
  rapid: string;
  /** Bounds of the projected cutting moves: x, y, width, height. */
  box: [number, number, number, number];
}

export function project(segments: readonly number[], turnDeg: number, tiltDeg: number): Projected {
  const a = (turnDeg * Math.PI) / 180;
  const e = (tiltDeg * Math.PI) / 180;
  const [ca, sa, ce, se] = [Math.cos(a), Math.sin(a), Math.cos(e), Math.sin(e)];
  const at = (x: number, y: number, z: number): [number, number] => {
    const x1 = x * ca - y * sa;
    const y1 = x * sa + y * ca;
    // Tilted: the back goes up, Z comes up the screen.
    return [x1, -(y1 * ce + z * se)];
  };
  const cut: string[] = [];
  const rapid: string[] = [];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const fmt = (v: number) => (Math.round(v * 100) / 100).toString();
  for (let i = 0; i + 7 < segments.length; i += 8) {
    const p = at(segments[i + 1]!, segments[i + 2]!, segments[i + 3]!);
    const q = at(segments[i + 4]!, segments[i + 5]!, segments[i + 6]!);
    // The view fits the cuts; rapids from the park position may run past it.
    for (const [x, y] of segments[i] === 0 ? [] : [p, q]) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    (segments[i] === 0 ? rapid : cut).push(`M${fmt(p[0])},${fmt(p[1])}L${fmt(q[0])},${fmt(q[1])}`);
  }
  const box: Projected['box'] = Number.isFinite(x0) ? [x0, y0, x1 - x0, y1 - y0] : [0, 0, 1, 1];
  return { cut: cut.join(''), rapid: rapid.join(''), box };
}
