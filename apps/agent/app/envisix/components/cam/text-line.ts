type Pt = [number, number];

/** Distance from `p` to the segment a–b, and how far along it the nearest point lies (0..1). */
function toSegment(p: Pt, a: Pt, b: Pt): { dist: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return { dist: Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t)), t };
}

/**
 * The open line a text click lands on (Estlcam: a click on a line puts the text along it) and
 * whether the text runs from the line's end: it starts at the end nearest to the click.
 */
export function textLineAt(
  lines: readonly { index: number; points: readonly Pt[] }[],
  at: Pt,
  tolerance: number,
): { line: number; reverse: boolean } | null {
  type Hit = { line: number; dist: number; along: number; length: number };
  let best = null as Hit | null;
  for (const { index, points } of lines) {
    let walked = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const hit = toSegment(at, a, b);
      if (hit.dist <= tolerance && (!best || hit.dist < best.dist)) {
        best = { line: index, dist: hit.dist, along: walked + hit.t * seg, length: 0 };
      }
      walked += seg;
    }
    if (best?.line === index) best.length = walked;
  }
  return best ? { line: best.line, reverse: best.along > best.length / 2 } : null;
}
