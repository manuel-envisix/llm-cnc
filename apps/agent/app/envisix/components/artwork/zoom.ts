import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';

export interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Wheel steps zoom by this factor, around the point under the mouse. */
const STEP = 1.25;
/** A press that moves less than this (screen px) is a click, not a pan. */
const CLICK_SLOP_PX = 6;

/**
 * Zoom (mouse wheel, buttons) and pan (drag) for an SVG drawing. A drag never counts as a click,
 * so clicking a shape or placing a point still works while the view is zoomed. `panButtons` are
 * the mouse buttons that pan (0 left, 1 middle, 2 right); `panEnabled` switches the left one off.
 */
export function useZoomPan(
  base: View,
  resetKey: string,
  panEnabled = true,
  panButtons: readonly number[] = [0, 1],
) {
  const [view, setView] = useState<View | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const current = view ?? base;

  // A new drawing starts fitted.
  useEffect(() => setView(null), [resetKey]);

  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number) => {
      setView((v) => {
        const cur = v ?? base;
        const w = Math.min(base.w * 4, Math.max(base.w / 40, cur.w / factor));
        const h = (w / cur.w) * cur.h;
        const px = cx ?? cur.x + cur.w / 2;
        const py = cy ?? cur.y + cur.h / 2;
        return {
          x: px - ((px - cur.x) / cur.w) * w,
          y: py - ((py - cur.y) / cur.h) * h,
          w,
          h,
        };
      });
    },
    [base],
  );

  // The wheel needs a non-passive listener so the page does not scroll while zooming.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const m = svg.getScreenCTM();
      const at = m ? new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()) : null;
      zoomAt(e.deltaY < 0 ? STEP : 1 / STEP, at?.x, at?.y);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const handlers = {
    onPointerDown: (e: PointerEvent<SVGSVGElement>) => {
      // Every press starts fresh: a flag left from an earlier pan never eats this click.
      suppressClick.current = false;
      // While placing a point the left button only clicks; the other pan buttons still pan.
      if (panButtons.includes(e.button) && (e.button !== 0 || panEnabled)) {
        drag.current = { x: e.clientX, y: e.clientY, view: current, moved: false };
      }
    },
    onPointerMove: (e: PointerEvent<SVGSVGElement>) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < CLICK_SLOP_PX) return;
      if (!d.moved) e.currentTarget.setPointerCapture(e.pointerId);
      d.moved = true;
      const scale = d.view.w / Math.max(1, e.currentTarget.clientWidth);
      setView({ ...d.view, x: d.view.x - dx * scale, y: d.view.y - dy * scale });
    },
    onPointerUp: () => {
      suppressClick.current = Boolean(drag.current?.moved);
      drag.current = null;
    },
    onPointerLeave: () => {
      if (!drag.current?.moved) drag.current = null;
    },
    /** Panning with the right button opens no context menu. */
    onContextMenu: (e: { preventDefault(): void }) => {
      if (panButtons.includes(2)) e.preventDefault();
    },
    /** Ends a pan without letting it click a shape. */
    onClickCapture: (e: { stopPropagation(): void; preventDefault(): void }) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        e.stopPropagation();
        e.preventDefault();
      }
    },
  };

  return {
    svgRef,
    viewBox: `${current.x} ${current.y} ${current.w} ${current.h}`,
    zoomed: view !== null,
    zoomIn: () => zoomAt(STEP),
    zoomOut: () => zoomAt(1 / STEP),
    fit: () => setView(null),
    handlers,
  };
}
