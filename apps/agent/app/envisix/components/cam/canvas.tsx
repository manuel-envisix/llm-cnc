import {
  useMemo,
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
import type { Preview } from '@/envisix/lib/types';

/**
 * Colour meaning as in Estlcam: a contour without operation is dark, an object whose depth is
 * still missing is yellow, engraving objects are blue, through cuts green, the selection red.
 */
export const STATE_COLOUR = {
  none: 'oklch(0.4 0.01 250)',
  missing: 'oklch(0.76 0.16 85)',
  engrave: 'oklch(0.52 0.17 255)',
  through: 'oklch(0.55 0.15 150)',
  selected: 'oklch(0.58 0.22 27)',
  pick: 'oklch(0.7 0.15 175)',
} as const;

export type ObjectState = 'none' | 'missing' | 'engrave' | 'through';

export function objectState(s: Shape): ObjectState {
  if (s.mode === 'skip') return 'none';
  if (s.depthSource === 'missing' || s.depthMm === null) return 'missing';
  return THROUGH.includes(s.mode) ? 'through' : 'engrave';
}

const loopPath = (loop: [number, number][]) => `M${loop.map(([x, y]) => `${x},${y}`).join('L')}Z`;

export function CamCanvas({
  data,
  groove,
  tool,
  selected,
  hover,
  toolpath,
  onHover,
  onObjectClick,
  onBackgroundClick,
  onPoint,
  gridMm = 0,
  editTabs = false,
  onTabRemove,
  onTabMove,
}: {
  data: Artwork;
  groove: number;
  tool: PaletteTool;
  selected: ReadonlySet<number>;
  hover: number | null;
  toolpath: Preview | null;
  onHover(index: number | null): void;
  onObjectClick(shape: Shape, additive: boolean): void;
  onBackgroundClick(): void;
  /** Click with a place tool, in drawing millimetres (Y up). */
  onPoint(x: number, y: number): void;
  /** Grid spacing in mm; 0 = about 20 lines across the drawing. */
  gridMm?: number;
  /** Tabs tool active: tab marks can be clicked (remove) and dragged (move). */
  editTabs?: boolean;
  onTabRemove?(region: number, at: [number, number]): void;
  onTabMove?(region: number, from: [number, number], to: [number, number]): void;
}) {
  const placing = tool.kind === 'place';
  const widthMm = data.widthMm;
  const heightMm = data.heightMm;
  const zoomBase = useMemo(() => {
    const pad = Math.max(groove, 2, 0.15 * Math.max(widthMm, heightMm));
    return { x: -pad, y: -pad, w: widthMm + 2 * pad, h: heightMm + 2 * pad };
  }, [groove, widthMm, heightMm]);
  // A place tool clicks with the left button and never pans (the middle button still does).
  const zoom = useZoomPan(zoomBase, data.artworkId, !placing);
  const mark = Math.max(3, Math.max(widthMm, heightMm) / 30);
  const grid = gridMm > 0 ? gridMm : gridStep(Math.max(widthMm, heightMm));

  const click = (e: ReactMouseEvent<SVGSVGElement>) => {
    const m = e.currentTarget.getScreenCTM();
    if (placing && m) {
      const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      onPoint(Math.round(at.x * 100) / 100, Math.round((heightMm - at.y) * 100) / 100);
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
        )}
        onClick={click}
        {...zoom.handlers}
        role="img"
        aria-label="Drawing and CAM objects"
        data-testid="cam-canvas"
      >
        <defs>
          <pattern id="cam-grid" width={grid} height={grid} patternUnits="userSpaceOnUse">
            <path
              d={`M${grid},0L0,0L0,${grid}`}
              fill="none"
              stroke="oklch(0.9 0.005 250)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          </pattern>
          {(['engrave', 'through', 'missing'] as const).map((k) => (
            <pattern
              key={k}
              id={`cam-hatch-${k}`}
              width={Math.max(0.8, widthMm / 120)}
              height={Math.max(0.8, widthMm / 120)}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={Math.max(0.8, widthMm / 120)}
                stroke={STATE_COLOUR[k]}
                strokeWidth={Math.max(0.8, widthMm / 120) * 0.3}
                opacity={0.55}
              />
            </pattern>
          ))}
        </defs>
        {/* SVG Y points down; the drawing uses Y up. */}
        <g transform={`translate(0 ${heightMm}) scale(1 -1)`}>
          {/* White work area with a grid, on the grey surround. */}
          <rect x={0} y={0} width={widthMm} height={heightMm} fill="white" />
          <rect x={0} y={0} width={widthMm} height={heightMm} fill="url(#cam-grid)" />
          <rect
            x={0}
            y={0}
            width={widthMm}
            height={heightMm}
            fill="none"
            stroke="oklch(0.7 0.01 250)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
          {data.shapes.map((s) => (
            <ObjectPath
              key={s.index}
              shape={s}
              groove={groove}
              selected={selected.has(s.index)}
              picking={hover === s.index && (tool.kind === 'assign' || tool.kind === 'select')}
              clickable={!placing}
              onClick={(additive) => onObjectClick(s, additive)}
              onHover={(on) => onHover(on ? s.index : null)}
            />
          ))}
          {(data.tabMarks ?? []).map((t, i) => (
            <TabMark
              key={`tab-${i}-${t.x}-${t.y}`}
              x={t.x}
              y={t.y}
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
          {toolpath && <ToolpathLayer preview={toolpath} origin={data.originMm} groove={groove} />}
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
      </svg>
    </div>
  );
}

/** One contour or object, coloured by its state; the band shows the real groove width. */
function ObjectPath({
  shape,
  groove,
  selected,
  picking,
  clickable,
  onClick,
  onHover,
}: {
  shape: Shape;
  groove: number;
  selected: boolean;
  picking: boolean;
  clickable: boolean;
  onClick(additive: boolean): void;
  onHover(on: boolean): void;
}) {
  // A copy has no outlines until the full geometry is fetched again.
  if (!shape.loops[0]) return null;
  const state = objectState(shape);
  const colour = selected ? STATE_COLOUR.selected : STATE_COLOUR[state];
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
      onClick={(e) => {
        if (!clickable) return;
        e.stopPropagation();
        onClick(e.shiftKey || e.ctrlKey || e.metaKey);
      }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <title>{`${shape.label}: ${shape.mode === 'skip' ? 'no operation' : MODE_LABEL[shape.mode]}${
        shape.depthMm ? `, ${fmt(shape.depthMm)} mm deep` : state === 'missing' ? ', depth missing' : ''
      }`}</title>
      {/* Area: pockets and V-carves hatched, through parts' holes when milled out. */}
      {band && (shape.mode === 'pocket' || shape.mode === 'vcarve') && (
        <path d={d} fillRule="evenodd" fill={`url(#cam-hatch-${band})`} pointerEvents="none" />
      )}
      {band && shape.mode === 'part' &&
        shape.loops.slice(1).map((loop, i) => (
          <path key={i} d={loopPath(loop)} fill={`url(#cam-hatch-${band})`} pointerEvents="none" />
        ))}
      {band && shape.mode === 'cutout' && (
        <path d={outer} fill={`url(#cam-hatch-${band})`} pointerEvents="none" />
      )}
      {/* The groove the tool leaves, at its real width. */}
      {band && (shape.mode === 'outline' || through) && (
        <path
          d={shape.mode === 'outline' || shape.mode === 'part-open' ? d : outer}
          fill="none"
          stroke={STATE_COLOUR[band]}
          strokeOpacity={0.25}
          strokeWidth={groove}
          strokeLinejoin="round"
          pointerEvents="none"
        />
      )}
      {band && shape.mode === 'drill' && (
        <circle
          cx={(x0 + x1) / 2}
          cy={(y0 + y1) / 2}
          r={Math.max(groove / 2, 0.5)}
          fill={STATE_COLOUR[band]}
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
        strokeDasharray={state === 'none' && !selected ? '4 3' : undefined}
        vectorEffect="non-scaling-stroke"
        pointerEvents="none"
      />
    </g>
  );
}

/**
 * One tab where the toolpath leaves it standing. With the Tabs tool a click removes it and a
 * drag moves it (it follows the pointer and lands on the contour nearest to the drop).
 */
function TabMark({
  x,
  y,
  widthMm,
  heightMm,
  editable,
  onRemove,
  onMove,
}: {
  x: number;
  y: number;
  widthMm: number;
  heightMm: number;
  editable: boolean;
  onRemove(): void;
  onMove(to: [number, number]): void;
}) {
  const [drag, setDrag] = useState<{ x: number; y: number; moved: boolean } | null>(null);
  /** Pointer position in drawing millimetres (the mark sits in the Y-flipped group). */
  const toDrawing = (e: ReactPointerEvent<SVGCircleElement>): [number, number] | null => {
    const g = e.currentTarget.parentElement as unknown as SVGGraphicsElement | null;
    const m = g?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100];
  };
  const at = drag ?? { x, y };
  return (
    <circle
      data-testid="tab-mark"
      cx={at.x}
      cy={at.y}
      r={Math.max(1, widthMm / 2)}
      fill={drag ? 'oklch(0.8 0.16 75 / 0.5)' : 'oklch(0.8 0.16 75 / 0.85)'}
      stroke={editable ? 'oklch(0.55 0.2 27)' : 'oklch(0.45 0.12 60)'}
      strokeWidth={editable ? 2 : 1}
      vectorEffect="non-scaling-stroke"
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
      <title>{`Tab: ${fmt(widthMm)} mm long, ${fmt(heightMm)} mm high${
        editable ? '. Click to remove, drag to move.' : ''
      }`}</title>
    </circle>
  );
}

/** A round grid step: about 20 lines across the drawing. */
function gridStep(size: number) {
  const raw = size / 20;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((f) => f * p).find((s) => s >= raw) ?? 10 * p;
}
