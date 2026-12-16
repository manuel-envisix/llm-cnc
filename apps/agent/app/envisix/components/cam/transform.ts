import type { AddedShape } from '@/envisix/components/artwork/model';
import { NO_GRID, gridOn, gridPoint, type Grid } from '@/envisix/components/cam/grid';

/**
 * Placement of a shape about its pivot (the centre of the shape as drawn): mirrored left to
 * right, scaled, turned by `rotateDeg`, moved by `dxMm`, `dyMm` (the server's `layout`).
 */
export interface Placement {
  dxMm: number;
  dyMm: number;
  rotateDeg: number;
  mirror?: boolean;
  scale?: number;
}

export type Pt = [number, number];

/** What the transforms need of a shape. */
export interface Placed {
  index: number;
  /** Bounds as placed: min x, min y, max x, max y. */
  bounds: [number, number, number, number];
  pivot?: [number, number];
}

export const NEUTRAL: Placement = { dxMm: 0, dyMm: 0, rotateDeg: 0 };

const r2 = (v: number) => Math.round(v * 100) / 100;
/** An angle in (−180, 180]. */
export const normDeg = (deg: number) => r2(((((deg % 360) + 540) % 360) - 180) || 0);

const pivotOf = (s: Placed): Pt =>
  s.pivot ?? [(s.bounds[0] + s.bounds[2]) / 2, (s.bounds[1] + s.bounds[3]) / 2];

type Box = [number, number, number, number];

/** Bounds of all shapes. */
function boundsOf(shapes: readonly Placed[]): Box {
  return shapes.reduce<Box>(
    (a, s) => [
      Math.min(a[0], s.bounds[0]),
      Math.min(a[1], s.bounds[1]),
      Math.max(a[2], s.bounds[2]),
      Math.max(a[3], s.bounds[3]),
    ],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
}

/** Centre of the bounds of all shapes. */
export function centreOf(shapes: readonly Placed[]): Pt {
  const b = boundsOf(shapes);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
}

function place(s: Placed, p: Placement, centre: Pt, extra: Partial<Placement>): Placement {
  const pivot = pivotOf(s);
  const next: Placement = {
    dxMm: r2(centre[0] - pivot[0]),
    dyMm: r2(centre[1] - pivot[1]),
    rotateDeg: p.rotateDeg,
    ...(p.mirror ? { mirror: true } : {}),
    ...(p.scale !== undefined && p.scale !== 1 ? { scale: p.scale } : {}),
    ...extra,
  };
  if (!next.mirror) delete next.mirror;
  if (next.scale === undefined || next.scale === 1) delete next.scale;
  return next;
}

/**
 * Mirrors the shapes about the centre of the selection, or about `about` (the reference point
 * set with Ref), as Estlcam's Spiegeln: `h` left to right,
 * `v` top to bottom. Mirroring after a turn by θ equals a mirror first and a turn by −θ
 * (left to right) or 180° − θ (top to bottom).
 */
export function mirrorLayout(
  shapes: readonly Placed[],
  layout: Readonly<Record<string, Placement>>,
  axis: 'h' | 'v',
  about?: Pt | null,
): Record<string, Placement> {
  const c = about ?? centreOf(shapes);
  return Object.fromEntries(
    shapes.map((s) => {
      const p = layout[String(s.index)] ?? NEUTRAL;
      const pivot = pivotOf(s);
      const at: Pt = [pivot[0] + p.dxMm, pivot[1] + p.dyMm];
      const moved: Pt = axis === 'h' ? [2 * c[0] - at[0], at[1]] : [at[0], 2 * c[1] - at[1]];
      const rotateDeg = normDeg(axis === 'h' ? -p.rotateDeg : 180 - p.rotateDeg);
      return [String(s.index), place(s, p, moved, { rotateDeg, mirror: !p.mirror })];
    }),
  );
}

/** Scales the shapes by `factor` about the centre of the selection (Estlcam Skalieren). */
export function scaleLayout(
  shapes: readonly Placed[],
  layout: Readonly<Record<string, Placement>>,
  factor: number,
): Record<string, Placement> {
  const c = centreOf(shapes);
  return Object.fromEntries(
    shapes.map((s) => {
      const p = layout[String(s.index)] ?? NEUTRAL;
      const pivot = pivotOf(s);
      const at: Pt = [pivot[0] + p.dxMm, pivot[1] + p.dyMm];
      const moved: Pt = [c[0] + (at[0] - c[0]) * factor, c[1] + (at[1] - c[1]) * factor];
      const scale = Math.round((p.scale ?? 1) * factor * 10000) / 10000;
      return [String(s.index), place(s, p, moved, { scale })];
    }),
  );
}

/**
 * A copy of `s` turned by `turnDeg` about `centre` and moved so that `centre` lands on `at`,
 * mirrored left to right about `centre` first when `mirror` is set (stamping).
 */
export function stampPlacement(
  s: Placed,
  p: Placement,
  centre: Pt,
  at: Pt,
  turnDeg: number,
  mirror: boolean,
): Placement {
  const pivot = pivotOf(s);
  const moved = stampPoint([pivot[0] + p.dxMm, pivot[1] + p.dyMm], at, centre, turnDeg, mirror);
  const rotateDeg = normDeg((mirror ? -p.rotateDeg : p.rotateDeg) + turnDeg);
  return place(s, p, moved, { rotateDeg, mirror: mirror !== Boolean(p.mirror) });
}

/** Where a point of the stamp source lands (see `stampPlacement`). */
export function stampPoint(q: Pt, at: Pt, centre: Pt, turnDeg: number, mirror: boolean): Pt {
  const a = (turnDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const x = (q[0] - centre[0]) * (mirror ? -1 : 1);
  const y = q[1] - centre[1];
  return [at[0] + x * c - y * s, at[1] + x * s + y * c];
}

/** The most added shapes an artwork holds (the `copies` limit of `update_artwork`). */
export const MAX_COPIES = 100;

/**
 * Copies of the selection in `columns` × `rows`, `gapMm` apart (the first cell is the
 * selection itself). Returns the new `copies` list and the layout of the copies.
 */
export function tileCopies(
  shapes: readonly Placed[],
  layout: Readonly<Record<string, Placement>>,
  copies: readonly AddedShape[],
  shapeCount: number,
  columns: number,
  rows: number,
  stepX: number,
  stepY: number,
): { copies: AddedShape[]; layout: Record<string, Placement>; added: number[] } | null {
  const cells = columns * rows - 1;
  if (cells <= 0 || copies.length + cells * shapes.length > MAX_COPIES) return null;
  const originals = shapeCount - copies.length;
  const nextCopies = [...copies];
  const nextLayout: Record<string, Placement> = {};
  const added: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      if (row === 0 && col === 0) continue;
      for (const s of shapes) {
        const index = shapeCount + nextCopies.length - copies.length;
        // A copy of an added shape repeats its entry (a copy of a copy copies the original).
        nextCopies.push(s.index >= originals ? copies[s.index - originals]! : s.index);
        const p = layout[String(s.index)] ?? NEUTRAL;
        nextLayout[String(index)] = {
          ...p,
          dxMm: r2(p.dxMm + col * stepX),
          dyMm: r2(p.dyMm + row * stepY),
        };
        added.push(index);
      }
    }
  }
  return { copies: nextCopies, layout: nextLayout, added };
}

/**
 * Estlcam's default tile spacing: the drawing plus one tool diameter on each side plus 1 mm, so
 * neighbouring copies share no groove. Measured in the Estlcam lab with a 3 mm tool: 33 mm became
 * 40 mm.
 */
export function tilePitch(shapes: readonly Placed[], grooveMm: number): [number, number] {
  const b = boundsOf(shapes);
  return [r2(b[2] - b[0] + 2 * grooveMm + 1), r2(b[3] - b[1] + 2 * grooveMm + 1)];
}

/** Width and height of the selection in mm. */
export function selectionSize(shapes: readonly Placed[]): [number, number] {
  const b = boundsOf(shapes);
  return [b[2] - b[0], b[3] - b[1]];
}

/** Moves of every cell but the first, for the preview of a tile. */
export function tileCells(columns: number, rows: number, stepX: number, stepY: number): Pt[] {
  const out: Pt[] = [];
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < columns; col++)
      if (row || col) out.push([r2(col * stepX), r2(row * stepY)]);
  return out;
}

/** Centre and corners of a box: the points of a dragged selection that snap. */
export function snapPointsOf(b: readonly [number, number, number, number]): Pt[] {
  return [
    [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
    [b[0], b[1]],
    [b[2], b[1]],
    [b[0], b[3]],
    [b[2], b[3]],
  ];
}

/**
 * Dragging the selection (Estlcam: Schieben): the move `delta`, changed so the nearest snap
 * point of the moved selection lands on a target (the centre mark of the work area, centres and
 * corners of other objects) when it is within `tolMm`; otherwise on the grid when one is set.
 * Returns the move and the target it snapped to (null: none).
 */
export function snapDrag(
  moving: readonly [number, number, number, number],
  delta: Pt,
  targets: readonly Pt[],
  tolMm: number,
  grid: Grid = NO_GRID,
): { delta: Pt; at: Pt | null } {
  const points = snapPointsOf(moving);
  let best: { d: number; delta: Pt; at: Pt } | null = null;
  for (const p of points) {
    const q: Pt = [p[0] + delta[0], p[1] + delta[1]];
    for (const t of targets) {
      const d = Math.hypot(t[0] - q[0], t[1] - q[1]);
      if (d <= tolMm && (!best || d < best.d)) {
        best = { d, delta: [r2(delta[0] + t[0] - q[0]), r2(delta[1] + t[1] - q[1])], at: t };
      }
    }
  }
  if (best) return { delta: best.delta, at: best.at };
  if (gridOn(grid)) {
    // The selection's centre on the grid.
    const [cx, cy] = points[0]!;
    const [gx, gy] = gridPoint([cx + delta[0], cy + delta[1]], grid);
    return { delta: [r2(gx - cx), r2(gy - cy)], at: null };
  }
  return { delta: [r2(delta[0]), r2(delta[1])], at: null };
}

/** Each selected shape's placement moved by `delta` (update_artwork layout). */
export function movedLayout(
  indexes: Iterable<number>,
  layout: Readonly<Record<string, Placement>>,
  delta: Pt,
): Record<string, Placement> {
  const out: Record<string, Placement> = {};
  for (const i of indexes) {
    const p = layout[String(i)] ?? NEUTRAL;
    out[String(i)] = { ...p, dxMm: r2(p.dxMm + delta[0]), dyMm: r2(p.dyMm + delta[1]) };
  }
  return out;
}

/**
 * Each shape turned by `turnDeg` about the centre of the selection, or about `about` (the
 * reference point set with Ref), as Move's rotation.
 */
export function turnLayout(
  shapes: readonly Placed[],
  layout: Readonly<Record<string, Placement>>,
  turnDeg: number,
  about?: Pt | null,
): Record<string, Placement> {
  const c = about ?? centreOf(shapes);
  return Object.fromEntries(
    shapes.map((s) => {
      const p = layout[String(s.index)] ?? NEUTRAL;
      return [String(s.index), stampPlacement(s, p, c, c, turnDeg, false)];
    }),
  );
}

/**
 * The angle a corner handle turns the selection by when dragged by `delta`: from the centre
 * `c` to the corner, then to the corner moved by `delta`. With `stepDeg` the angle is rounded
 * to that step (Align to grid: 15°).
 */
export function dragTurnDeg(c: Pt, corner: Pt, delta: Pt, stepDeg = 0): number {
  const a0 = Math.atan2(corner[1] - c[1], corner[0] - c[0]);
  const a1 = Math.atan2(corner[1] + delta[1] - c[1], corner[0] + delta[0] - c[0]);
  const deg = normDeg(((a1 - a0) * 180) / Math.PI);
  return stepDeg > 0 ? normDeg(Math.round(deg / stepDeg) * stepDeg) : deg;
}

/** One cell of a Tile preview: turned by `turnDeg` about `about`, then moved by `move`. */
export interface TileCell {
  move: Pt;
  turnDeg: number;
  about: Pt;
}

/** Where a drawing point of the selection lands in a Tile cell. */
export function cellPoint(q: Pt, c: TileCell): Pt {
  const a = (c.turnDeg * Math.PI) / 180;
  const u = q[0] - c.about[0];
  const v = q[1] - c.about[1];
  return [
    c.about[0] + u * Math.cos(a) - v * Math.sin(a) + c.move[0],
    c.about[1] + u * Math.sin(a) + v * Math.cos(a) + c.move[1],
  ];
}

/**
 * Tile in a circle (Estlcam): `count` places around `centre` (the selection is the first),
 * each `stepDeg` further clockwise, the copies turned with it.
 */
export function circleCells(count: number, stepDeg: number, centre: Pt): TileCell[] {
  return Array.from({ length: Math.max(0, count) }, (_, k) => ({
    move: [0, 0] as Pt,
    turnDeg: normDeg(-k * stepDeg),
    about: centre,
  }));
}

/** The copies of a circular Tile, as `tileCopies` gives them for the grid. */
export function circleCopies(
  shapes: readonly Placed[],
  layout: Readonly<Record<string, Placement>>,
  copies: readonly AddedShape[],
  shapeCount: number,
  count: number,
  stepDeg: number,
  centre: Pt,
): { copies: AddedShape[]; layout: Record<string, Placement>; added: number[] } | null {
  const cells = count - 1;
  if (cells <= 0 || copies.length + cells * shapes.length > MAX_COPIES) return null;
  const originals = shapeCount - copies.length;
  const nextCopies = [...copies];
  const nextLayout: Record<string, Placement> = {};
  const added: number[] = [];
  for (const cell of circleCells(count, stepDeg, centre).slice(1)) {
    for (const s of shapes) {
      const index = shapeCount + nextCopies.length - copies.length;
      nextCopies.push(s.index >= originals ? copies[s.index - originals]! : s.index);
      const p = layout[String(s.index)] ?? NEUTRAL;
      nextLayout[String(index)] = stampPlacement(s, p, centre, centre, cell.turnDeg, false);
      added.push(index);
    }
  }
  return { copies: nextCopies, layout: nextLayout, added };
}
