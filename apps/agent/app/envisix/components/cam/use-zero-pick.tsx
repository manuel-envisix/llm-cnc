import { useEffect, useMemo, useState } from 'react';
import { NO_GRID, type Grid } from '@/envisix/components/cam/grid';
import type { Artwork } from '@/envisix/components/artwork/model';
import type { PaletteId } from '@/envisix/components/cam/operations';
import {
  circleThrough,
  distinctivePoints,
  intersection,
  lineAt,
  snapPoint,
  type Pt,
  type Segment,
} from '@/envisix/components/cam/zero-pick';

/** Pointer reach of snapping and line picking, in screen pixels. */
const SNAP_PX = 10;
const STROKE = { vectorEffect: 'non-scaling-stroke' as const, fill: 'none', pointerEvents: 'none' as const };
const GREEN = 'oklch(0.62 0.19 145)';
const BLUE = 'oklch(0.6 0.15 255)';
const RED = 'oklch(0.58 0.22 27)';
const r2 = (v: number) => Math.round(v * 100) / 100;

type ZeroMode = 'auto' | 'intersect' | 'circle';

/** Tools with Estlcam's point column (Zero, Text, Stamp, Drill). */
export type PointBase = 'zero' | 'text' | 'stamp' | 'drill' | 'ref' | 'tile';

/** The point function of a tool with the point column: `<base>-auto` and so on. */
const modeOf = (id: PaletteId, base: PointBase): ZeroMode | null =>
  id === `${base}-intersect`
    ? 'intersect'
    : id === `${base}-circle`
      ? 'circle'
      : id === `${base}-auto` || id === base
        ? 'auto'
        : null;

/**
 * The Zero tool's three ways to pick X0 Y0, as in Estlcam: Automatic snaps to distinctive points
 * of the drawing and the grid (Ctrl places it freely), Crossing takes two straight lines,
 * Circle centre three points along a circle. The tool stays active after a zero is set.
 */
export function useZeroPick({
  data,
  activeId,
  gridMm,
  onSet,
  base = 'zero',
}: {
  data: Artwork | null;
  activeId: PaletteId;
  gridMm: Grid;
  onSet(at: Pt): void;
  /** Which tool's point column this serves; Text and Stamp pick their point the same way. */
  base?: PointBase;
}) {
  const mode = modeOf(activeId, base);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [mmPerPx, setMmPerPx] = useState(0.1);
  const [free, setFree] = useState(false);
  const [lines, setLines] = useState<Segment[]>([]);
  const [points, setPoints] = useState<Pt[]>([]);

  useEffect(() => {
    setLines([]);
    setPoints([]);
  }, [mode, data?.artworkId]);

  // Ctrl turns snapping off while it is held (Estlcam).
  useEffect(() => {
    if (!mode) return;
    const key = (e: KeyboardEvent) => setFree(e.ctrlKey || e.metaKey);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    };
  }, [mode]);

  const polylines = useMemo(
    () => (data && mode ? [...data.shapes.flatMap((s) => s.loops), ...(data.lines ?? [])] : []),
    [data, mode],
  );
  const marks = useMemo(
    () =>
      data && mode
        ? distinctivePoints(
            data.shapes.flatMap((s) => s.loops),
            data.lines ?? [],
          )
        : [],
    [data, mode],
  );
  const tol = SNAP_PX * mmPerPx;
  const target =
    mode === 'auto' && cursor ? snapPoint(free ? [] : marks, cursor, tol, free ? NO_GRID : gridMm) : null;
  const hoverLine = mode === 'intersect' && cursor ? lineAt(polylines, cursor, tol) : null;
  const crossing = lines[0] && hoverLine ? intersection(lines[0], hoverLine) : null;
  const circle =
    mode === 'circle' && points.length === 2 && cursor
      ? circleThrough(points[0]!, points[1]!, cursor)
      : null;

  const set = (p: Pt) => onSet([r2(p[0]), r2(p[1])]);

  /** A click in the drawing; true when the zero tool took it. */
  const click = (x: number, y: number) => {
    if (!mode) return false;
    const p: Pt = [x, y];
    if (mode === 'auto') {
      set(snapPoint(free ? [] : marks, p, tol, free ? NO_GRID : gridMm).at);
    } else if (mode === 'intersect') {
      const l = lineAt(polylines, p, tol);
      if (!l) return true;
      if (!lines[0]) {
        setLines([l]);
        return true;
      }
      const at = intersection(lines[0], l);
      setLines([]);
      if (at) set(at);
    } else {
      const next = [...points, p];
      if (next.length < 3) {
        setPoints(next);
        return true;
      }
      setPoints([]);
      const c = circleThrough(next[0]!, next[1]!, next[2]!);
      if (c) set(c.centre);
    }
    return true;
  };

  const dot = (at: Pt, color: string, r: number, id?: string, snapped?: boolean) => (
    <circle
      data-snapped={snapped === undefined ? undefined : String(snapped)}
      cx={at[0]}
      cy={at[1]}
      r={r * mmPerPx}
      fill={color}
      stroke="white"
      strokeWidth={1}
      vectorEffect="non-scaling-stroke"
      pointerEvents="none"
      data-testid={id}
    />
  );
  const line = (l: Segment, key: string) => (
    <path key={key} d={`M${l[0][0]},${l[0][1]}L${l[1][0]},${l[1][1]}`} stroke={GREEN} strokeWidth={3} {...STROKE} />
  );

  const overlay = mode && (
    <g data-testid="cam-zero-pick" data-mode={mode}>
      {/* Snap points: grey dots, as Estlcam marks them while a point function is active. */}
      {mode === 'auto' &&
        !free &&
        marks.map((m, i) => (
          <circle
            key={i}
            cx={m[0]}
            cy={m[1]}
            r={2.5 * mmPerPx}
            fill="oklch(0.6 0 0)"
            pointerEvents="none"
          />
        ))}
      {/* Stamp draws its own reference dot with the preview. */}
      {target &&
        base !== 'stamp' &&
        (base === 'drill'
          ? // Drill: red at a free point, blue where it snapped (Estlcam).
            dot(target.at, target.kind === 'free' ? RED : BLUE, 5, 'cam-drill-point', target.kind !== 'free')
          : dot(target.at, BLUE, 5, 'cam-zero-target'))}
      {lines.map((l, i) => line(l, `picked-${i}`))}
      {hoverLine && line(hoverLine, 'hover')}
      {crossing && dot(crossing, BLUE, 5, 'cam-zero-target')}
      {mode === 'circle' && (
        <>
          {points.map((p, i) => (
            <g key={i}>{dot(p, GREEN, 4)}</g>
          ))}
          {cursor && dot(cursor, GREEN, 4)}
          {circle && (
            <>
              <circle
                cx={circle.centre[0]}
                cy={circle.centre[1]}
                r={circle.radius}
                stroke={GREEN}
                strokeWidth={2}
                {...STROKE}
              />
              {dot(circle.centre, BLUE, 5, 'cam-zero-target')}
            </>
          )}
        </>
      )}
    </g>
  );

  return {
    mode,
    overlay,
    /** Where Automatic puts the point under the pointer, and whether it snapped there. */
    target,
    click,
    /** Escape drops the lines and points picked so far. */
    reset: () => {
      setLines([]);
      setPoints([]);
    },
    cursor: (at: Pt | null, perPx: number) => {
      setCursor(at);
      setMmPerPx(perPx);
    },
  };
}
