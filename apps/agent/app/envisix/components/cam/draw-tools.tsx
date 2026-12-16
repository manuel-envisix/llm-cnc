import { useEffect, useMemo, useState } from 'react';
import { NO_GRID, gridOn, gridPoint, type Grid } from '@/envisix/components/cam/grid';
import type { AddedShape, Artwork, Mode } from '@/envisix/components/artwork/model';
import { NumberField } from '@/envisix/components/cam/number-field';
import type { PaletteTool } from '@/envisix/components/cam/operations';
import {
  buildGraph,
  closes,
  enclosedArea,
  route,
  snap,
  type Pt,
  type Snap,
} from '@/envisix/components/cam/trace';
import { stampPlacement, stampPoint } from '@/envisix/components/cam/transform';
import { cn } from '@/envisix/lib/utils';

/** Snap distance on screen, in pixels. */
const SNAP_PX = 8;
const STROKE = { vectorEffect: 'non-scaling-stroke' as const, fill: 'none', pointerEvents: 'none' as const };
const r2 = (v: number) => Math.round(v * 100) / 100;
const pathOf = (pts: readonly Pt[], close = false) =>
  pts.length ? `M${pts.map(([x, y]) => `${x},${y}`).join('L')}${close ? 'Z' : ''}` : '';

interface Trace {
  points: Pt[];
  /** Point count and snap before every step, for Backspace. */
  steps: { count: number; last: Snap | null }[];
  /** Where the last point sits on the drawing (null: a free point). */
  last: Snap | null;
}

export interface DrawChange extends Record<string, unknown> {
  copies?: AddedShape[];
  drawnLines?: Pt[][];
  layout?: Artwork['layout'];
  modes?: Record<string, Mode>;
}

/**
 * Manual contours (trace tools) and stamping: pointer state, the preview drawn over the
 * objects, and what a click commits.
 */
export function useDrawTools({
  data,
  tool,
  selection,
  gridMm = NO_GRID,
  stampTarget = null,
  refAt = null,
  onCommit,
}: {
  data: Artwork | null;
  tool: PaletteTool;
  selection: ReadonlySet<number>;
  /** Grid spacing set by the operator; manual contours snap to it (0: no grid snapping). */
  gridMm?: Grid;
  /**
   * Where the stamp lands, from the point column (Automatic snaps it): the preview follows it
   * and the reference dot is blue when it snapped, red when free (Estlcam). Null: the pointer.
   */
  stampTarget?: { at: Pt; kind: 'point' | 'grid' | 'free' } | null;
  /** The reference point set with Ref: the copies are placed by it instead of the centre. */
  refAt?: Pt | null;
  /** Saves the added shapes and selects `select` (null: the selection stays). */
  onCommit(change: DrawChange, select: number[] | null): Promise<void>;
}) {
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [mmPerPx, setMmPerPx] = useState(0.1);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [stampAngle, setStampAngle] = useState(0);
  const [turned, setTurned] = useState(0);
  const [stampMirror, setStampMirror] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const tracing = tool.kind === 'trace';
  const stamping = tool.kind === 'stamp';

  // Another tool or drawing drops the unfinished contour and the stamp turn (Estlcam resets both
  // when the main tool changes).
  useEffect(() => {
    setTrace(null);
    setTurned(0);
    setNote(null);
  }, [tool.id, data?.artworkId]);
  useEffect(() => setTurned(0), [selection]);

  const graph = useMemo(() => {
    if (!data || !tracing) return null;
    return buildGraph([...data.shapes.flatMap((s) => s.loops), ...(data.lines ?? [])]);
  }, [data, tracing]);

  const tol = SNAP_PX * mmPerPx;
  const snapped = useMemo(
    () => (graph && cursor ? snap(graph, cursor, tol) : null),
    [graph, cursor, tol],
  );
  // Drawing points win; elsewhere the point lands on the grid (Estlcam: Raster 1 × 1 mm).
  const onGrid = !snapped && cursor && gridOn(gridMm) ? gridPoint(cursor, gridMm) : null;
  const target: Pt | null = snapped?.at ?? onGrid ?? cursor;
  const suggestion = useMemo(
    () => (graph && trace?.last && snapped ? route(graph, trace.last, snapped) : null),
    [graph, trace, snapped],
  );

  const finish = async (points: Pt[]) => {
    if (!data || !tool.mode) return;
    if (enclosedArea(points) < 0.01) {
      setNote('The contour encloses no area.');
      return;
    }
    const index = data.shapes.length;
    setTrace(null);
    await onCommit(
      {
        copies: [...data.copies, { points: points.map(([x, y]): Pt => [r2(x), r2(y)]) }],
        modes: { [String(index)]: tool.mode },
      },
      [index],
    );
  };

  /** Engrave and Carve may end a manual contour open (Estlcam: the checkmark). */
  const canOpen = tool.mode === 'outline' || tool.mode === 'vcarve';
  const finishOpen = async (points: Pt[]) => {
    if (!data || points.length < 2) return;
    setTrace(null);
    await onCommit(
      {
        drawnLines: [
          ...(data.drawnLines ?? []),
          points.map(([x, y]): Pt => [r2(x), r2(y)]),
        ],
      },
      null,
    );
  };

  const traceClick = (at: Pt, straight: boolean) => {
    const p = target ?? at;
    if (!trace) {
      setNote(null);
      setTrace({ points: [p], steps: [], last: snapped });
      return;
    }
    const add = !straight && suggestion ? suggestion.slice(1) : [p];
    if (closes(trace.points, p, tol)) {
      // Back at the start: the way there, without repeating the start point.
      void finish([...trace.points, ...add.slice(0, -1)]);
      return;
    }
    setTrace({
      points: [...trace.points, ...add],
      steps: [...trace.steps, { count: trace.points.length, last: trace.last }],
      last: snapped,
    });
  };

  /** The selection and its centre, the reference point of stamping (Estlcam: Ref). */
  const stampSource = useMemo(() => {
    if (!data || selection.size === 0) return null;
    const shapes = data.shapes.filter((s) => selection.has(s.index) && s.loops[0]);
    if (!shapes.length) return null;
    const b = shapes.reduce<[number, number, number, number]>(
      (a, s) => [
        Math.min(a[0], s.bounds[0]),
        Math.min(a[1], s.bounds[1]),
        Math.max(a[2], s.bounds[2]),
        Math.max(a[3], s.bounds[3]),
      ],
      [Infinity, Infinity, -Infinity, -Infinity],
    );
    return { shapes, centre: refAt ?? ([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] as Pt) };
  }, [data, selection, refAt]);

  const stampTurn = turned + stampAngle;

  const stampClick = async (at: Pt) => {
    if (!data || !stampSource) return;
    const { shapes, centre } = stampSource;
    const first = data.shapes.length;
    const originals = first - data.copies.length;
    const layout: Artwork['layout'] = {};
    const copies = [...data.copies];
    shapes.forEach((s, j) => {
      // A copy of an added shape repeats its entry (a copy of a copy copies the original).
      copies.push(s.index >= originals ? data.copies[s.index - originals]! : s.index);
      // The copy is the source mirrored (when set) and turned by the stamp angle about the
      // selection centre, and moved to the pointer.
      const p = data.layout[String(s.index)] ?? { dxMm: 0, dyMm: 0, rotateDeg: 0 };
      layout[String(first + j)] = stampPlacement(s, p, centre, at, stampTurn, stampMirror);
    });
    await onCommit({ copies, layout }, null);
    setTurned(stampTurn);
  };

  /** A click on the drawing; false when these tools do not take it. */
  const point = (x: number, y: number, right = false) => {
    if (tracing) {
      traceClick([x, y], right);
      return true;
    }
    if (stamping) {
      if (!right) void stampClick([x, y]);
      return true;
    }
    return false;
  };
  /** A stamp at a point picked by the point column. */
  const stamp = (at: Pt) => void stampClick(at);

  const overlay = (
    <g data-testid="cam-draw-overlay">
      {tracing && trace && (
        <>
          <path
            d={pathOf(trace.points)}
            stroke="oklch(0.55 0.15 150)"
            strokeWidth={2}
            {...STROKE}
            data-testid="cam-trace"
          />
          {target && (
            <path
              d={pathOf(suggestion ?? [trace.points[trace.points.length - 1]!, target])}
              stroke={suggestion ? 'oklch(0.55 0.15 150)' : 'oklch(0.5 0.01 250)'}
              strokeWidth={2}
              strokeDasharray="5 3"
              {...STROKE}
              data-testid="cam-trace-suggestion"
            />
          )}
          <circle
            cx={trace.points[0]![0]}
            cy={trace.points[0]![1]}
            r={5 * mmPerPx}
            stroke="oklch(0.55 0.15 150)"
            strokeWidth={2}
            {...STROKE}
          />
        </>
      )}
      {tracing && snapped && (
        <rect
          x={snapped.at[0] - 4 * mmPerPx}
          y={snapped.at[1] - 4 * mmPerPx}
          width={8 * mmPerPx}
          height={8 * mmPerPx}
          stroke={snapped.kind === 'node' ? 'oklch(0.58 0.22 27)' : 'oklch(0.52 0.17 255)'}
          strokeWidth={1.5}
          {...STROKE}
          data-testid="cam-snap"
        />
      )}
      {tracing && onGrid && (
        <path
          d={`M${onGrid[0] - 4 * mmPerPx},${onGrid[1]}h${8 * mmPerPx}M${onGrid[0]},${onGrid[1] - 4 * mmPerPx}v${8 * mmPerPx}`}
          stroke="oklch(0.52 0.17 255)"
          strokeWidth={1.5}
          {...STROKE}
          data-testid="cam-grid-snap"
        />
      )}
      {stamping && stampSource && (stampTarget?.at ?? cursor) && (
        <g data-testid="cam-stamp-preview">
          {stampSource.shapes.map((s) =>
            s.loops.map((loop, k) => (
              <path
                key={`${s.index}-${k}`}
                d={pathOf(
                  loop.map((q) =>
                    stampPoint(
                      q,
                      (stampTarget?.at ?? cursor)!,
                      stampSource.centre,
                      stampTurn,
                      stampMirror,
                    ),
                  ),
                  true,
                )}
                stroke="oklch(0.52 0.17 255)"
                strokeWidth={1.5}
                strokeDasharray="4 3"
                {...STROKE}
              />
            )),
          )}
          <circle
            cx={(stampTarget?.at ?? cursor)![0]}
            cy={(stampTarget?.at ?? cursor)![1]}
            r={5 * mmPerPx}
            fill={stampTarget && stampTarget.kind !== 'free' ? 'oklch(0.6 0.15 255)' : 'oklch(0.58 0.22 27)'}
            stroke="white"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            data-testid="cam-stamp-at"
            data-snapped={stampTarget && stampTarget.kind !== 'free' ? 'true' : 'false'}
          />
        </g>
      )}
    </g>
  );

  const status = tracing
    ? (note ??
      (trace
        ? `${trace.points.length} points. Left click: ${suggestion ? 'the green way' : 'a straight line'}; right click: straight; Enter closes${canOpen ? ', Shift+Enter ends it open' : ''}, Backspace takes back.`
        : 'Click the start point on the drawing (or anywhere for a free point).'))
    : stamping
      ? stampSource
        ? `Click to place a copy of ${stampSource.shapes.length} object${stampSource.shapes.length === 1 ? '' : 's'}; turned ${r2(stampTurn)}°${stampMirror ? ', mirrored' : ''}.`
        : 'Select objects first (Select tool), then stamp them.'
      : null;

  const stampPanel = stamping ? (
    <section
      className={cn(
        'pointer-events-auto flex items-center gap-2 rounded-lg border border-line-strong bg-[oklch(0.92_0.003_250)] p-2 text-xs shadow-sm',
      )}
      aria-label="Stamp"
    >
      <h3 className="font-semibold">Stamp (Stempeln)</h3>
      <span className="text-muted-foreground">angle per stamp</span>
      <NumberField
        aria-label="Angle per stamp (degrees)"
        title="Every stamp turns the copy this much further (Estlcam: Winkel)."
        value={stampAngle}
        min={-360}
        onCommit={(v) => setStampAngle(v ?? 0)}
        className="h-6 w-16 bg-white"
      />
      <span className="text-muted-foreground">° · turned {r2(turned)}°</span>
      <label
        className="flex items-center gap-1"
        title="Mirror the copies left to right before turning (Estlcam: Spiegeln)."
      >
        <input
          type="checkbox"
          checked={stampMirror}
          onChange={(e) => setStampMirror(e.target.checked)}
        />
        Mirror
      </label>
    </section>
  ) : null;

  return {
    overlay,
    status,
    stampPanel,
    stamp,
    /** Pointer position from the canvas. */
    cursor: (at: Pt | null, perPx: number) => {
      setCursor(at);
      if (perPx !== mmPerPx) setMmPerPx(perPx);
    },
    point,
    /** Backspace while drawing: takes back the last step; false when nothing is drawn. */
    back: () => {
      if (!trace) return false;
      const step = trace.steps[trace.steps.length - 1];
      if (!step) setTrace(null);
      else
        setTrace({
          points: trace.points.slice(0, step.count),
          steps: trace.steps.slice(0, -1),
          last: step.last,
        });
      return true;
    },
    /** Enter: closes the contour with a straight line; Shift+Enter ends it open (Engrave, Carve). */
    close: (open = false) => {
      if (open && canOpen && trace && trace.points.length >= 2) void finishOpen(trace.points);
      else if (trace && trace.points.length >= 3) void finish(trace.points);
    },
    /** A line is being drawn that may end open. */
    canFinishOpen: canOpen && (trace?.points.length ?? 0) >= 2,
    finishOpen: () => {
      if (trace) void finishOpen(trace.points);
    },
    /** Escape: drops the unfinished contour; false when there is none. */
    cancel: () => {
      if (!trace) return false;
      setTrace(null);
      return true;
    },
  };
}
