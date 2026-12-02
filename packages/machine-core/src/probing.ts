/**
 * Probing engine (ADR-0010): pure geometry shared by simulation and the physical machine. The
 * controller runs the moves; this module decides where the work origin is from a contact.
 *
 * Effective offset convention: the distance from the probe's contact face to the work origin it
 * establishes, for a zero-diameter tool. The tool radius is added here, exactly once.
 */

export type ProbeDirection = 1 | -1;

/** Which way the tool moves to touch the corner plate's lips, per stock corner. */
export function cornerDirections(
  corner: 'front-left' | 'front-right' | 'back-left' | 'back-right',
) {
  return {
    X: (corner.endsWith('left') ? 1 : -1) as ProbeDirection,
    Y: (corner.startsWith('front') ? 1 : -1) as ProbeDirection,
  };
}

/**
 * Work coordinate of the tool centre at the moment of an X or Y contact.
 *
 * The contact face is `toolRadius` ahead of the tool centre in the probing direction and the stock
 * edge is `effectiveOffset` further. Envisix keeps the work origin at the stock's front-left
 * corner, so probing a right or back edge shifts by the stock size (`stockSizeMm`).
 */
export function workCoordinateAtSideContact(
  direction: ProbeDirection,
  toolRadiusMm: number,
  effectiveOffsetMm: number,
  stockSizeMm: number,
): number {
  const edge = direction * (toolRadiusMm + effectiveOffsetMm);
  return direction > 0 ? -edge : stockSizeMm - edge;
}

/** Work Z of the tool tip at a Z contact: the contact face is `effectiveOffset` above Z0. */
export function workZAtContact(effectiveOffsetMm: number): number {
  return effectiveOffsetMm;
}

/** Angle (degrees) of a stock edge from two contacts on it, measured from the machine axis. */
export function edgeAngleDeg(
  first: { along: number; across: number },
  second: { along: number; across: number },
): number {
  return (Math.atan2(second.across - first.across, second.along - first.along) * 180) / Math.PI;
}
