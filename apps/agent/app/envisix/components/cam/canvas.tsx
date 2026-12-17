import { chamferBand, grooveCentre, grooveWidth } from './side-band';
import { NO_GRID, gridOn, type Grid } from '@/envisix/components/cam/grid';
import {
  type ReactNode,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Button } from '@/envisix/components/ui/button';
import { cn } from '@/envisix/lib/utils';
import { MODE_LABEL, THROUGH, type Artwork, type Shape } from '@/envisix/components/artwork/model';
import { fmt } from '@/envisix/components/artwork/cutting-controls';
import { ToolpathLayer } from '@/envisix/components/artwork/toolpath-view';
import { useZoomPan } from '@/envisix/components/artwork/zoom';
import type { PaletteTool } from '@/envisix/components/cam/operations';
import {
  DRILL_PICK_PX,
  contourAt,
  onLoop,
  type ContourHit,
} from '@/envisix/components/cam/contour-pick';
import { circleOf } from '@/envisix/components/cam/zero-pick';

/**
 * Colour meaning as in Estlcam: a contour without operation is dark, an object whose depth is
 * still missing is yellow, engraving objects are blue, through cuts green, the selection red.
 */
export const STATE_COLOUR = {
  none: 'oklch(0.15 0 0)',
  missing: 'oklch(0.76 0.16 85)',
  engrave: 'oklch(0.52 0.17 255)',
  // Estlcam shades objects with a depth from green (shallowest) to blue (deepest); see depthColour.
  through: 'oklch(0.52 0.17 255)',
  selected: 'oklch(0.58 0.22 27)',
  pick: 'oklch(0.7 0.15 175)',
} as const;

export type ObjectState = 'none' | 'missing' | 'engrave' | 'through';

/**
 * Colour of an object `depthMm` deep among objects from `minMm` to `maxMm` deep: green for the
 * shallowest, blue for the deepest, blue when all are equally deep (Estlcam).
 */
export function depthColour(depthMm: number, minMm: number, maxMm: number): string {
  const t = maxMm > minMm ? Math.min(1, Math.max(0, (depthMm - minMm) / (maxMm - minMm))) : 1;
  const mix = (a: number, b: number, k = 1) => Math.round((a + (b - a) * t) * k) / k;
  return `oklch(${mix(0.62, 0.52, 1000)} ${mix(0.17, 0.17, 1000)} ${mix(150, 255)})`;
}

/** Depth of an object that has one, for its colour. */
const depthOf = (s: Shape): number | null => {
  const st = objectState(s);
  return st === 'engrave' || st === 'through' ? (s.depthMm ?? null) : null;
};

export function objectState(s: Shape): ObjectState {
  if (s.mode === 'skip' || s.mode === 'island') return 'none';
  if (s.depthSource === 'missing' || s.depthMm === null) return 'missing';
  return THROUGH.includes(s.mode) ? 'through' : 'engrave';
}

/** Pick distance of a contour line, in screen pixels. */
const PICK_PX = 8;
/** Drill and circular pocket reach further: Estlcam takes the nearest circle well away from it. */
/** Reach of the tab dot around a selected part's path, in screen pixels. */
const TAB_PICK_PX = 20;
const drills = (tool: PaletteTool) =>
  tool.mode === 'drill' || tool.mode === 'circle-pocket' || tool.mode === 'thread';
/** Drill takes only circles from a distance (Estlcam); other lines give their points. */
const drillable = (tool: PaletteTool) =>
  drills(tool) ? (loop: readonly [number, number][]) => circleOf(loop) !== null : undefined;

const loopPath = (loop: [number, number][]) => `M${loop.map(([x, y]) => `${x},${y}`).join('L')}Z`;

export function CamCanvas({
  data,
  groove,
  tool,
  selected,
  selectedLines,
  hover,
  toolpath,
  toolAt,
  onHover,
  onObjectClick,
  onContourClick,
  onLineClick,
  onBackgroundClick,
  onPoint,
  gridMm = NO_GRID,
  editTabs = false,
  onTabRemove,
  onTabMove,
  onBox,
  selectsDrawing = false,
  workArea = null,
  onCursor,
  onDrag,
  overlay,
}: {
  data: Artwork;
  groove: number;
  tool: PaletteTool;
  selected: ReadonlySet<number>;
  hover: number | null;
  /** Moves of the G-code (stride 8, work coordinates), drawn over the drawing. */
  toolpath: { segments: number[]; segmentStride: number } | null;
  /** Where the tool is during Preview playback (G-code X Y); null when not playing. */
  toolAt?: [number, number] | null;
  onHover(index: number | null): void;
  onObjectClick(shape: Shape, additive: boolean, single?: boolean): void;
  /**
   * Click on a contour line with an operation tool. Estlcam works per contour: `loop` 0 is the
   * outer outline of the shape, 1 and up its holes. The pointer must be near the line; a click
   * inside the material picks nothing.
   */
  onContourClick?(shape: Shape, loop: number, additive: boolean): void;
  /** Click on an open line (Select: engrave or leave it out; Engrave: engrave it). */
  /** A click on an open line; `additive` with Shift or Ctrl. */
  /** `at`: where the line was clicked, in drawing mm. */
  onLineClick?(line: number, additive: boolean, at: [number, number]): void;
  /** Open lines in the selection (Estlcam: a line selected for its depth). */
  selectedLines?: ReadonlySet<number>;
  /**
   * Select filters Drawing and Layer (Estlcam Zeichnung, Ebene): clicks also take drawing elements
   * without an operation. With the Object filter (false) only objects with an operation are picked.
   */
  selectsDrawing?: boolean;
  onBackgroundClick(): void;
  /**
   * Click with a place, trace or stamp tool, in drawing millimetres (Y up). `right` is a right
   * click without dragging (a manual contour takes it as a straight point).
   */
  onPoint(x: number, y: number, right?: boolean): void;
  /** Grid spacing in mm; 0 = about 20 lines across the drawing. */
  gridMm?: Grid;
  /** Tabs tool active: tab marks can be clicked (remove) and dragged (move). */
  editTabs?: boolean;
  onTabRemove?(region: number, at: [number, number]): void;
  onTabMove?(region: number, from: [number, number], to: [number, number]): void;
  /**
   * A box drawn with the left button: the shapes inside it (dragged left to right) or touching it
   * (right to left), as in Estlcam. Shift or Ctrl adds them to the selection.
   */
  onBox?(indexes: number[], additive: boolean): void;
  /** The workpiece (Arbeitsbereich), in drawing millimetres; null = the drawing's own size. */
  workArea?: { x: number; y: number; w: number; h: number } | null;
  /** Pointer position in drawing millimetres and the size of one screen pixel in mm. */
  onCursor?(at: [number, number] | null, mmPerPx: number): void;
  /**
   * Set while selected objects can be dragged (Move panel open): the move so far in drawing mm,
   * `done` on release. A press on a selected object starts it.
   */
  /**
   * Dragging the selection or one of its handles (`data-move-handle` on an overlay element):
   * `handle` is that attribute, or `move` for the selected objects themselves.
   */
  onDrag?:
    | ((delta: [number, number], done: boolean, mmPerPx: number, handle: string) => void)
    | undefined;
  /** Drawn over the objects in drawing coordinates (Y up): manual contour, stamp preview. */
  overlay?: ReactNode;
}) {
  const placing = tool.kind === 'place' || tool.kind === 'trace' || tool.kind === 'stamp';
  const widthMm = data.widthMm;
  // Shallowest and deepest object and engraved line, for the colours by depth (Estlcam).
  const depths = [
    ...data.shapes.map(depthOf),
    ...(data.lines ?? []).map((_, i) =>
      data.openLines?.[i]?.mode === 'skip' ? null : (data.openLines?.[i]?.depthMm ?? data.depthMm),
    ),
  ].filter((d): d is number => d !== null && d !== undefined);
  const depthRange: [number, number] = depths.length
    ? [Math.min(...depths), Math.max(...depths)]
    : [0, 0];
  const heightMm = data.heightMm;
  const area = workArea ?? { x: 0, y: 0, w: widthMm, h: heightMm };
  const zoomBase = useMemo(() => {
    const x0 = Math.min(0, area.x);
    const y0 = Math.min(0, area.y);
    const x1 = Math.max(widthMm, area.x + area.w);
    const y1 = Math.max(heightMm, area.y + area.h);
    const pad = Math.max(groove, 2, 0.08 * Math.max(x1 - x0, y1 - y0));
    // SVG Y points down: the drawing's y is flipped about its height.
    return { x: x0 - pad, y: heightMm - y1 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
  }, [groove, widthMm, heightMm, area.x, area.y, area.w, area.h]);
  // Right and middle button pan, the wheel zooms; the left button selects (Estlcam).
  const zoom = useZoomPan(zoomBase, data.artworkId, true, [1, 2]);
  const mark = Math.max(3, Math.max(widthMm, heightMm) / 30);
  // The grid lines: the edit panel's grid through the job's zero, else round automatic lines.
  const auto = gridStep(Math.max(area.w, area.h));
  const grid = gridOn(gridMm)
    ? { x: gridMm.x, y: gridMm.y, at: gridMm.at ?? [0, 0] }
    : { x: auto, y: auto, at: [0, 0] };

  /** Locked objects (Estlcam Sperren) take no part in picking and selection. */
  const free = useMemo(() => data.shapes.filter((s) => !s.locked && !s.erased), [data.shapes]);
  /** What Select may pick: with the Object filter only objects that have an operation. */
  const pickable = (s: Shape) => selectsDrawing || s.mode !== 'skip';
  /** The selection box: start and current point, in SVG user units. */
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  /** Operation tools pick single contours by their line (Estlcam Auto). */
  const picksContours = tool.kind === 'assign' && !!onContourClick && !placing;
  const [contour, setContour] = useState<ContourHit | null>(null);
  /** Tabs tool: where a click would put a tab, on the path of a selected part (Estlcam). */
  const [tabAt, setTabAt] = useState<[number, number] | null>(null);
  const pickTab = (at: [number, number] | null, mmPx: number) => {
    if (!editTabs || !at) return setTabAt(null);
    let best: { at: [number, number]; dist: number } | null = null;
    for (const sh of data.shapes) {
      if (!selected.has(sh.index) || !sh.loops[0] || !THROUGH.includes(sh.mode)) continue;
      const side = sh.mode === 'cutout' ? -1 : 1;
      const hit = onLoop(at, sh.loops[0], (side * groove) / 2);
      if (!best || hit.dist < best.dist) best = hit;
    }
    setTabAt(best && best.dist <= TAB_PICK_PX * mmPx ? best.at : null);
  };
  const pickContour = (at: [number, number] | null, mmPx: number) => {
    const next =
      picksContours && at
        ? contourAt(free, at, (drills(tool) ? DRILL_PICK_PX : PICK_PX) * mmPx, drillable(tool))
        : null;
    setContour((cur) =>
      cur?.shape === next?.shape && cur?.loop === next?.loop ? cur : next,
    );
  };
  const boxStart = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(
    null,
  );
  const swallowClick = useRef(false);
  const dragStart = useRef<{
    at: [number, number];
    cx: number;
    cy: number;
    moved: boolean;
    handle: string;
  } | null>(
    null,
  );
  const rightDown = useRef<{ cx: number; cy: number } | null>(null);
  /** Drawing millimetres (Y up) of a screen point, rounded to 0.01 mm. */
  const toDrawing = (svg: SVGSVGElement, cx: number, cy: number): [number, number] => {
    const p = toSvg(svg, cx, cy);
    return [Math.round(p.x * 100) / 100, Math.round((heightMm - p.y) * 100) / 100];
  };
  const mmPerPx = (svg: SVGSVGElement) => {
    const m = svg.getScreenCTM();
    return m && m.a ? 1 / m.a : 1;
  };
  const toSvg = (svg: SVGSVGElement, cx: number, cy: number) => {
    const m = svg.getScreenCTM();
    const p = m ? new DOMPoint(cx, cy).matrixTransform(m.inverse()) : { x: 0, y: 0 };
    return { x: p.x, y: p.y };
  };
  const boxHandlers = {
    onPointerDown: (e: ReactPointerEvent<SVGSVGElement>) => {
      zoom.handlers.onPointerDown(e);
      swallowClick.current = false;
      rightDown.current = e.button === 2 ? { cx: e.clientX, cy: e.clientY } : null;
      const target = e.target as Element;
      const handle =
        target.closest('[data-move-handle]')?.getAttribute('data-move-handle') ??
        (target.closest('[data-testid="cam-object"][data-selected]') ? 'move' : null);
      if (onDrag && e.button === 0 && handle) {
        dragStart.current = {
          at: toDrawing(e.currentTarget, e.clientX, e.clientY),
          cx: e.clientX,
          cy: e.clientY,
          moved: false,
          handle,
        };
        return;
      }
      if (e.button !== 0 || placing || !onBox) return;
      const p = toSvg(e.currentTarget, e.clientX, e.clientY);
      boxStart.current = { ...p, cx: e.clientX, cy: e.clientY, moved: false };
    },
    onPointerMove: (e: ReactPointerEvent<SVGSVGElement>) => {
      zoom.handlers.onPointerMove(e);
      const at = toDrawing(e.currentTarget, e.clientX, e.clientY);
      if (onCursor) onCursor(at, mmPerPx(e.currentTarget));
      pickContour(at, mmPerPx(e.currentTarget));
      pickTab(at, mmPerPx(e.currentTarget));
      const d = dragStart.current;
      if (d && onDrag) {
        if (!d.moved && Math.hypot(e.clientX - d.cx, e.clientY - d.cy) < 4) return;
        if (!d.moved) e.currentTarget.setPointerCapture(e.pointerId);
        d.moved = true;
        const [x, y] = toDrawing(e.currentTarget, e.clientX, e.clientY);
        onDrag([x - d.at[0], y - d.at[1]], false, mmPerPx(e.currentTarget), d.handle);
        return;
      }
      const s = boxStart.current;
      if (!s) return;
      if (!s.moved && Math.hypot(e.clientX - s.cx, e.clientY - s.cy) < 6) return;
      if (!s.moved) e.currentTarget.setPointerCapture(e.pointerId);
      s.moved = true;
      const p = toSvg(e.currentTarget, e.clientX, e.clientY);
      setBox({ x0: s.x, y0: s.y, x1: p.x, y1: p.y });
    },
    onPointerUp: (e: ReactPointerEvent<SVGSVGElement>) => {
      zoom.handlers.onPointerUp();
      const r = rightDown.current;
      rightDown.current = null;
      if (r && e.button === 2 && placing && Math.hypot(e.clientX - r.cx, e.clientY - r.cy) < 5) {
        const [x, y] = toDrawing(e.currentTarget, e.clientX, e.clientY);
        onPoint(x, y, true);
        return;
      }
      const d = dragStart.current;
      dragStart.current = null;
      if (d?.moved && onDrag) {
        const [x, y] = toDrawing(e.currentTarget, e.clientX, e.clientY);
        swallowClick.current = true;
        onDrag([x - d.at[0], y - d.at[1]], true, mmPerPx(e.currentTarget), d.handle);
        return;
      }
      const s = boxStart.current;
      boxStart.current = null;
      if (!s?.moved || !box) return;
      setBox(null);
      swallowClick.current = true;
      // Box in drawing millimetres (Y up).
      const x0 = Math.min(box.x0, box.x1);
      const x1 = Math.max(box.x0, box.x1);
      const y0 = heightMm - Math.max(box.y0, box.y1);
      const y1 = heightMm - Math.min(box.y0, box.y1);
      const crossing = box.x1 < box.x0;
      const hit = free
        .filter((sh) => {
          if (!sh.loops[0] || (tool.kind === 'select' && !pickable(sh))) return false;
          const [a, b, c, d] = sh.bounds;
          return crossing
            ? a <= x1 && c >= x0 && b <= y1 && d >= y0
            : a >= x0 && c <= x1 && b >= y0 && d <= y1;
        })
        .map((sh) => sh.index);
      onBox?.(hit, e.shiftKey || e.ctrlKey || e.metaKey);
    },
    onPointerLeave: (e: ReactPointerEvent<SVGSVGElement>) => {
      onCursor?.(null, mmPerPx(e.currentTarget));
      pickContour(null, 1);
      pickTab(null, 1);
      zoom.handlers.onPointerLeave();
    },
    onContextMenu: zoom.handlers.onContextMenu,
    onClickCapture: (e: ReactMouseEvent<SVGSVGElement>) => {
      if (swallowClick.current) {
        swallowClick.current = false;
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      zoom.handlers.onClickCapture(e);
    },
  };

  const click = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (picksContours) {
      const at = toDrawing(e.currentTarget, e.clientX, e.clientY);
      const hit = contourAt(
        free,
        at,
        (drills(tool) ? DRILL_PICK_PX : PICK_PX) * mmPerPx(e.currentTarget),
        drillable(tool),
      );
      const shape = hit && data.shapes.find((s) => s.index === hit.shape);
      if (hit && shape) onContourClick!(shape, hit.loop, e.shiftKey || e.ctrlKey || e.metaKey);
      // Drill away from any circle: a hole at the picked point.
      else if (tool.mode === 'drill') onPoint(at[0], at[1]);
      else onBackgroundClick();
      return;
    }
    if (placing) {
      const [x, y] = toDrawing(e.currentTarget, e.clientX, e.clientY);
      onPoint(x, y);
      return;
    }
    onBackgroundClick();
  };

  return (
    <div className="absolute inset-0 bg-[oklch(0.82_0.005_250)]">
      <div className="absolute left-1/2 top-2 z-10 flex -translate-x-1/2 gap-1" aria-label="Zoom">
        <Button size="sm" variant="outline" className="h-6 bg-panel px-2" onClick={zoom.zoomIn} aria-label="Zoom in">
          +
        </Button>
        <Button size="sm" variant="outline" className="h-6 bg-panel px-2" onClick={zoom.zoomOut} aria-label="Zoom out">
          −
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-6 bg-panel px-2"
          disabled={!zoom.zoomed}
          onClick={zoom.fit}
          title="Show the whole drawing"
        >
          Fit
        </Button>
      </div>
      <svg
        ref={zoom.svgRef}
        viewBox={zoom.viewBox}
        className={cn(
          'absolute inset-0 block size-full touch-none select-none',
          placing ? 'cursor-crosshair' : 'cursor-default',
          onDrag && '[&_[data-selected]]:cursor-move',
        )}
        onClick={click}
        {...boxHandlers}
        role="img"
        aria-label="Drawing and CAM objects"
        data-testid="cam-canvas"
      >
        <defs>
          <pattern
            id="cam-grid"
            x={grid.at[0]}
            y={grid.at[1]}
            width={grid.x}
            height={grid.y}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M${grid.x},0L0,0L0,${grid.y}`}
              fill="none"
              stroke="oklch(0.9 0.005 250)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          </pattern>
        </defs>
        {/* SVG Y points down; the drawing uses Y up. */}
        <g transform={`translate(0 ${heightMm}) scale(1 -1)`}>
          {/* White work area (the workpiece) with a grid, on the grey surround. */}
          <g data-testid="cam-work-area" pointerEvents="none">
            <rect x={area.x} y={area.y} width={area.w} height={area.h} fill="white" />
            <rect
              x={area.x}
              y={area.y}
              width={area.w}
              height={area.h}
              fill="url(#cam-grid)"
              stroke="oklch(0.7 0.01 250)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          </g>
          {/* Open lines of the drawing: engraved at their own or the job depth unless left out;
              yellow while neither depth is set, red when selected (as Estlcam colours objects). */}
          {data.lines && data.lines.length > 0 && (
            <g data-testid="cam-open-lines" pointerEvents="none">
              {data.lines.map((l, i) => {
                const info = data.openLines?.[i];
                if (info?.erased) return null;
                const engraved = info?.mode !== 'skip';
                const depth = info?.depthMm ?? data.depthMm;
                const stroke = selectedLines?.has(i)
                  ? STATE_COLOUR.selected
                  : !engraved
                    ? STATE_COLOUR.none
                    : depth === null
                      ? STATE_COLOUR.missing
                      : depthColour(depth, depthRange[0], depthRange[1]);
                // A V-bit line is as wide as its own depth makes it.
                const width = depth === null ? groove : grooveWidth(data.tool, depth);
                const centre = grooveCentre(l, info?.side, width);
                return (
                  <g key={i}>
                  {engraved && (
                    // The groove the tool leaves, on the line or beside it (Estlcam).
                    <path
                      data-testid="cam-line-band"
                      data-side={info?.side ?? 'centre'}
                      d={`M${centre.map(([x, y]) => `${x},${y}`).join('L')}`}
                      fill="none"
                      stroke={stroke}
                      strokeOpacity={0.25}
                      strokeWidth={width}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  <path
                    data-engraved={engraved || undefined}
                    data-selected={selectedLines?.has(i) || undefined}
                    d={`M${l.map(([x, y]) => `${x},${y}`).join('L')}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={engraved ? 1.5 : 1}
                    vectorEffect="non-scaling-stroke"
                  />
                  </g>
                );
              })}
            </g>
          )}
          {data.shapes.filter((s) => !s.erased).map((s) => (
            <ObjectPath
              key={s.index}
              shape={s}
              tint={depthOf(s) === null ? null : depthColour(depthOf(s)!, depthRange[0], depthRange[1])}
              step={Math.max(0.8, widthMm / 120)}
              groove={groove}
              selected={selected.has(s.index)}
              picking={hover === s.index && tool.kind === 'select' && pickable(s)}
              clickable={
                !placing && !picksContours && !s.locked && (tool.kind !== 'select' || pickable(s))
              }
              locked={s.locked === true}
              onClick={(additive, single) => onObjectClick(s, additive, single)}
              onHover={(on) => onHover(on ? s.index : null)}
            />
          ))}
          {tabAt && (
            <circle
              data-testid="cam-tab-at"
              cx={tabAt[0]}
              cy={tabAt[1]}
              r={Math.max(groove / 2, 0.6)}
              fill="oklch(0.62 0.19 145)"
              stroke="oklch(0.3 0.05 145)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          )}
          {/* The contour under the pointer, alone: it takes the operation on a click. */}
          {picksContours &&
            contour &&
            (() => {
              const loop = data.shapes.find((sh) => sh.index === contour.shape)?.loops[contour.loop];
              if (!loop) return null;
              const xs = loop.map((q) => q[0]);
              const ys = loop.map((q) => q[1]);
              const centre = [
                (Math.min(...xs) + Math.max(...xs)) / 2,
                (Math.min(...ys) + Math.max(...ys)) / 2,
              ];
              return (
                <g pointerEvents="none">
                <path
                  data-testid="cam-contour-pick"
                  data-shape={contour.shape}
                  data-loop={contour.loop}
                  d={loopPath(loop)}
                  fill="none"
                  stroke={STATE_COLOUR.pick}
                  strokeOpacity={0.8}
                  strokeWidth={4}
                  vectorEffect="non-scaling-stroke"
                />
                {drills(tool) && (
                  <circle
                    data-testid="cam-drill-at"
                    cx={centre[0]}
                    cy={centre[1]}
                    r={Math.max(groove / 2, 0.8)}
                    fill="oklch(0.62 0.15 255)"
                  />
                )}
                </g>
              );
            })()}
          {/* Open lines take clicks above the shapes: engrave or leave out a line. */}
          {onLineClick &&
            !placing &&
            (tool.kind === 'select' || (tool.kind === 'assign' && tool.mode === 'outline')) &&
            (data.lines ?? []).map((l, i) =>
              data.openLines?.[i]?.locked || data.openLines?.[i]?.erased ? null : (
              <path
                key={`line-hit-${i}`}
                data-testid="cam-open-line"
                // The Object filter leaves plain drawing lines alone (Estlcam).
                pointerEvents={
                  tool.kind === 'select' && !selectsDrawing && data.openLines?.[i]?.mode === 'skip'
                    ? 'none'
                    : undefined
                }
                d={`M${l.map(([x, y]) => `${x},${y}`).join('L')}`}
                fill="none"
                stroke="transparent"
                strokeWidth={8}
                vectorEffect="non-scaling-stroke"
                className="cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  const svg = e.currentTarget.ownerSVGElement;
                  onLineClick(
                    i,
                    e.shiftKey || e.ctrlKey || e.metaKey,
                    svg ? toDrawing(svg, e.clientX, e.clientY) : l[0]!,
                  );
                }}
              >
                <title>{`Open line ${i + 1}: ${
                  data.openLines?.[i]?.mode === 'skip'
                    ? 'left out'
                    : data.openLines?.[i]?.depthMm
                      ? `engraved ${fmt(data.openLines[i]!.depthMm!)} mm deep`
                      : 'engraved at the job depth'
                }. Click to ${tool.kind === 'select' ? 'select it, Shift adds' : 'engrave it'}.`}</title>
              </path>
            ))}
          {(data.tabMarks ?? []).map((t, i) => (
            <TabMark
              key={`tab-${i}-${t.x}-${t.y}`}
              x={t.x}
              y={t.y}
              path={t.path}
              groove={groove}
              round={data.shapes[t.region]?.tabs?.round ?? data.tabs.round ?? false}
              widthMm={data.shapes[t.region]?.tabs?.widthMm ?? data.tabs.widthMm}
              heightMm={data.shapes[t.region]?.tabs?.heightMm ?? data.tabs.heightMm}
              editable={editTabs}
              onRemove={() => onTabRemove?.(t.region, [t.x, t.y])}
              onMove={(to) => onTabMove?.(t.region, [t.x, t.y], to)}
            />
          ))}
          {Object.values(data.startPoints)
            .flat()
            .map(([x, y], i) => (
              <rect
                key={`start-${i}`}
                x={x - Math.max(1, groove * 0.5)}
                y={y - Math.max(1, groove * 0.5)}
                width={Math.max(2, groove)}
                height={Math.max(2, groove)}
                fill="var(--env-hold, #f59e0b)"
                stroke="white"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              >
                <title>Start point</title>
              </rect>
            ))}
          {overlay}
          {toolpath && <ToolpathLayer preview={toolpath} origin={data.originMm} groove={groove} />}
          {toolAt && (
            <circle
              data-testid="cam-play-tool"
              cx={toolAt[0] - data.originMm[0]}
              cy={toolAt[1] - data.originMm[1]}
              r={Math.max(0.8, groove / 2)}
              fill="oklch(0.6 0.24 27)"
              pointerEvents="none"
            />
          )}
          {/* The job's X0 Y0 (Nullpunkt): X axis orange, Y axis violet as on the machine pages. */}
          {data.zeroMm && (
            <g data-testid="artwork-zero" pointerEvents="none" strokeWidth={2} vectorEffect="non-scaling-stroke">
              <line
                x1={data.zeroMm[0]}
                x2={data.zeroMm[0] + mark}
                y1={data.zeroMm[1]}
                y2={data.zeroMm[1]}
                stroke="var(--env-axis-x)"
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={data.zeroMm[0]}
                x2={data.zeroMm[0]}
                y1={data.zeroMm[1]}
                y2={data.zeroMm[1] + mark}
                stroke="var(--env-axis-y)"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx={data.zeroMm[0]}
                cy={data.zeroMm[1]}
                r={mark / 8}
                fill="white"
                stroke="var(--env-ink)"
                vectorEffect="non-scaling-stroke"
              />
              <title>X0 Y0</title>
            </g>
          )}
        </g>
        {box && (
          <rect
            data-testid="cam-select-box"
            x={Math.min(box.x0, box.x1)}
            y={Math.min(box.y0, box.y1)}
            width={Math.abs(box.x1 - box.x0)}
            height={Math.abs(box.y1 - box.y0)}
            fill={box.x1 < box.x0 ? 'oklch(0.7 0.15 150 / 0.08)' : 'oklch(0.6 0.17 255 / 0.08)'}
            stroke={box.x1 < box.x0 ? 'oklch(0.55 0.15 150)' : 'oklch(0.52 0.17 255)'}
            strokeWidth={1}
            strokeDasharray={box.x1 < box.x0 ? '4 3' : undefined}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
        )}
      </svg>
    </div>
  );
}

/** One contour or object, coloured by its state; the band shows the real groove width. */
function ObjectPath({
  shape,
  tint,
  step,
  groove,
  selected,
  picking,
  clickable,
  locked,
  onClick,
  onHover,
}: {
  shape: Shape;
  /** Colour by depth when the object has one (depthColour). */
  tint: string | null;
  /** Spacing of the hatch lines, in mm. */
  step: number;
  groove: number;
  selected: boolean;
  picking: boolean;
  clickable: boolean;
  /** Locked: drawn pale, clicks go through to what lies below. */
  locked?: boolean;
  /** single: Ctrl held, the one object inside its group (Estlcam). */
  onClick(additive: boolean, single: boolean): void;
  onHover(on: boolean): void;
}) {
  // A copy has no outlines until the full geometry is fetched again.
  if (!shape.loops[0]) return null;
  const state = objectState(shape);
  const shade = state === 'missing' ? STATE_COLOUR.missing : (tint ?? STATE_COLOUR[state]);
  const colour = selected ? STATE_COLOUR.selected : state === 'none' ? STATE_COLOUR.none : shade;
  const hatch = `cam-hatch-object-${shape.index}`;
  const d = shape.loops.map(loopPath).join('');
  const outer = loopPath(shape.loops[0]);
  const through = THROUGH.includes(shape.mode);
  const band = state === 'none' ? null : state;
  const [x0, y0, x1, y1] = shape.bounds;
  return (
    <g
      className={clickable ? 'cursor-pointer' : undefined}
      data-testid="cam-object"
      data-state={state}
      data-selected={selected || undefined}
      data-locked={locked || undefined}
      opacity={locked ? 0.3 : undefined}
      pointerEvents={locked ? 'none' : undefined}
      onClick={(e) => {
        if (!clickable) return;
        e.stopPropagation();
        onClick(e.shiftKey || e.ctrlKey || e.metaKey, e.ctrlKey || e.metaKey);
      }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <title>{`${shape.label}: ${shape.mode === 'skip' ? 'no operation' : MODE_LABEL[shape.mode]}${
        shape.depthMm ? `, ${fmt(shape.depthMm)} mm deep` : state === 'missing' ? ', depth missing' : ''
      }`}</title>
      {band && (
        <defs>
          <pattern
            id={hatch}
            width={step}
            height={step}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line
              x1={0}
              y1={0}
              x2={0}
              y2={step}
              stroke={shade}
              strokeWidth={step * 0.3}
              opacity={0.55}
            />
          </pattern>
        </defs>
      )}
      {/* Area: pockets and V-carves hatched, through parts' holes when milled out. */}
      {band &&
        (shape.mode === 'pocket' || shape.mode === 'vcarve' || shape.mode === 'circle-pocket') && (
        <path d={d} fillRule="evenodd" fill={`url(#${hatch})`} pointerEvents="none" />
      )}
      {band && shape.mode === 'part' && shape.cutsHoles !== false &&
        shape.loops.slice(1).map((loop, i) => (
          <path key={i} d={loopPath(loop)} fill={`url(#${hatch})`} pointerEvents="none" />
        ))}
      {/* The groove the tool leaves, at its real width. */}
      {band && (shape.mode === 'outline' || through) && (
        <path
          data-side={shape.mode === 'outline' ? (shape.side ?? 'centre') : undefined}
          d={
            shape.mode === 'outline' && shape.side && shape.side !== 'centre'
              ? shape.loops.map((l) => loopPath(grooveCentre(l, shape.side, groove, true))).join('')
              : shape.mode === 'outline' || shape.mode === 'part-open'
                ? d
                : outer
          }
          fill="none"
          stroke={shade}
          strokeOpacity={0.25}
          strokeWidth={groove}
          strokeLinejoin="round"
          pointerEvents="none"
        />
      )}
      {/* The chamfer: a grey band on the edge, in the material (Estlcam). */}
      {band && (shape.chamferMm ?? 0) > 0 && (
        <path
          data-testid="cam-chamfer"
          d={shape.loops
            .map((l, i) =>
              loopPath(
                chamferBand(
                  l,
                  i,
                  shape.mode === 'part' || shape.mode === 'part-open',
                  shape.chamferMm!,
                ),
              ),
            )
            .join('')}
          fill="none"
          stroke="oklch(0.45 0 0)"
          strokeOpacity={0.45}
          strokeWidth={shape.chamferMm}
          pointerEvents="none"
        />
      )}
      {band && shape.mode === 'drill' && (
        <circle
          cx={(x0 + x1) / 2}
          cy={(y0 + y1) / 2}
          r={Math.max(groove / 2, 0.5)}
          fill={shade}
          fillOpacity={0.5}
          pointerEvents="none"
        />
      )}
      {/* Transparent fill catches clicks inside the contour. */}
      <path d={d} fillRule="evenodd" fill="transparent" stroke="none" />
      {picking && (
        <path
          d={d}
          fill="none"
          stroke={STATE_COLOUR.pick}
          strokeOpacity={0.6}
          strokeWidth={6}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      )}
      <path
        d={d}
        fill="none"
        stroke={colour}
        strokeWidth={selected ? 2.5 : state === 'none' ? 1 : 1.6}
        vectorEffect="non-scaling-stroke"
        pointerEvents="none"
      />
    </g>
  );
}

/**
 * One tab where the toolpath leaves it standing: the bridge it keeps in the groove, as long as the
 * set tab length and as wide as the tool, following the contour. Rounded and square tabs look the
 * same from above; the tooltip names the form. With the Tabs tool a click removes it
 * and a drag moves it (it follows the pointer and lands on the contour nearest to the drop).
 */
function TabMark({
  x,
  y,
  path,
  groove,
  widthMm,
  heightMm,
  round,
  editable,
  onRemove,
  onMove,
}: {
  x: number;
  y: number;
  path: [number, number][] | undefined;
  groove: number;
  widthMm: number;
  heightMm: number;
  round: boolean;
  editable: boolean;
  onRemove(): void;
  onMove(to: [number, number]): void;
}) {
  const [drag, setDrag] = useState<{ x: number; y: number; moved: boolean } | null>(null);
  /** Pointer position in drawing millimetres (the mark sits in the Y-flipped group). */
  const toDrawing = (e: ReactPointerEvent<SVGGElement>): [number, number] | null => {
    const g = e.currentTarget.parentElement as unknown as SVGGraphicsElement | null;
    const m = g?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100];
  };
  const at = drag ?? { x, y };
  const width = Math.max(0.5, groove);
  const band = !drag && path && path.length > 1;
  // A tab is a gap in the band, as in Estlcam: material that stays.
  const fill = drag ? 'oklch(1 0 0 / 0.6)' : 'oklch(1 0 0)';
  const edge = editable ? 'oklch(0.55 0.2 27)' : 'oklch(0.45 0.12 60)';
  return (
    <g
      data-testid="tab-mark"
      pointerEvents={editable ? 'all' : 'none'}
      className={editable ? 'cursor-move' : undefined}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (!editable || e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x, y, moved: false });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const p = toDrawing(e);
        if (!p) return;
        const moved = drag.moved || Math.hypot(p[0] - x, p[1] - y) > widthMm / 4;
        setDrag({ x: p[0], y: p[1], moved });
      }}
      onPointerUp={(e) => {
        if (!drag) return;
        e.stopPropagation();
        const done = drag;
        setDrag(null);
        if (done.moved) onMove([done.x, done.y]);
        else onRemove();
      }}
    >
      <title>{`Tab: ${fmt(widthMm)} mm long, ${fmt(heightMm)} mm high, ${round ? 'rounded' : 'square'}${
        editable ? '. Click to remove, drag to move.' : ''
      }`}</title>
      {band ? (
        <>
          {/* Outline first: a slightly wider band in the edge colour. */}
          <path
            d={`M ${path.map(([px, py]) => `${px} ${py}`).join(' L ')}`}
            fill="none"
            stroke={edge}
            strokeWidth={width + 0.3}
            strokeLinecap="butt"
            strokeLinejoin="round"
          />
          <path
            data-testid="tab-band"
            d={`M ${path.map(([px, py]) => `${px} ${py}`).join(' L ')}`}
            fill="none"
            stroke={fill}
            strokeWidth={width}
            strokeLinecap="butt"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <circle
          cx={at.x}
          cy={at.y}
          r={Math.max(1, (widthMm + groove) / 2)}
          fill={fill}
          stroke={edge}
          strokeWidth={editable ? 2 : 1}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </g>
  );
}

/** A round grid step: about 20 lines across the drawing. */
function gridStep(size: number) {
  const raw = size / 20;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((f) => f * p).find((s) => s >= raw) ?? 10 * p;
}
