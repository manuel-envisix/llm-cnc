import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/envisix/lib/api';
import type { SideView } from '@/envisix/lib/types';
import { cn } from '@/lib/utils';

/**
 * Side view of the drawing's G-code (Estlcam Seitenansicht): every move of every tool seen from
 * the front (X–Z) or the side (Y–Z), with the workpiece, the spoilboard and its allowance, the
 * safety height, the tabs and the deepest cut. It is made from the G-code the drawing would give
 * now, so it shows what the machine would do before a job exists.
 */

/** Loads the side view while it (or the toolpath preview) is shown; again when the drawing changes. */
export function useSideView(enabled: boolean, version: unknown) {
  const [view, setView] = useState<SideView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setView(null);
      setError(null);
      return;
    }
    let live = true;
    setLoading(true);
    // A short wait: several quick edits make one request.
    const timer = setTimeout(() => {
      api
        .action<SideView>('get_side_view', { includeSegments: true })
        .then((v) => {
          if (!live) return;
          setView(v);
          setError(null);
        })
        .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)))
        .finally(() => live && setLoading(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [enabled, version]);
  return { view, error, loading };
}

/** All moves of all tools, for the toolpath overlay of the top view. */
export function allSegments(view: SideView | null) {
  if (!view) return null;
  // concat, not push(...): a long program has more numbers than a call takes arguments.
  const segments = ([] as number[]).concat(...view.tools.map((t) => t.segments ?? []));
  return { segments, segmentStride: 8 };
}

const TOOL_COLOURS = ['oklch(0.45 0.16 255)', 'oklch(0.5 0.15 150)', 'oklch(0.5 0.17 300)'];
const HIGHLIGHT = 'oklch(0.55 0.2 30)';
const TAB = 'oklch(0.72 0.17 70)';

const fmt = (v: number) =>
  (Math.round(v * 100) / 100).toLocaleString('en', { maximumFractionDigits: 2 });

type Axis = 'x' | 'y';

interface Props {
  view: SideView | null;
  error: string | null;
  loading: boolean;
  /** Selected shapes and open lines; their moves are drawn on top in the highlight colour. */
  selected: ReadonlySet<number>;
  selectedLines: ReadonlySet<number>;
  hover: number | null;
  onSelect: (key: string, add: boolean) => void;
  onHover: (key: string | null) => void;
}

export function SideViewPanel({
  view,
  error,
  loading,
  selected,
  selectedLines,
  hover,
  onSelect,
  onHover,
}: Props) {
  const [axis, setAxis] = useState<Axis>('x');
  const [rapids, setRapids] = useState(false);
  const [rowHover, setRowHover] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 180 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() =>
      setSize({ w: Math.max(200, el.clientWidth), h: Math.max(100, el.clientHeight) }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [cursor, setCursor] = useState<{ px: number; py: number } | null>(null);

  const marked = useMemo(() => {
    const keys = new Set<string>();
    for (const i of selected) keys.add(`s${i}`);
    for (const i of selectedLines) keys.add(`l${i}`);
    if (hover !== null) keys.add(`s${hover}`);
    if (rowHover) keys.add(rowHover);
    return keys;
  }, [selected, selectedLines, hover, rowHover]);

  // Scales: the horizontal axis in mm across the workpiece; Z stretched to fill the height.
  const frame = useMemo(() => {
    if (!view) return null;
    const { stock } = view;
    const lo0 = axis === 'x' ? stock.xMm : stock.yMm;
    const hi0 = lo0 + (axis === 'x' ? stock.widthMm : stock.depthMm);
    let lo = lo0;
    let hi = hi0;
    for (const t of view.tools) {
      const s = t.segments ?? [];
      for (let i = 0; i < s.length; i += 8) {
        if (s[i] !== 1) continue;
        const a = axis === 'x' ? s[i + 1]! : s[i + 2]!;
        const b = axis === 'x' ? s[i + 4]! : s[i + 5]!;
        lo = Math.min(lo, a, b);
        hi = Math.max(hi, a, b);
      }
    }
    const pad = (hi - lo) * 0.03 + 1;
    lo -= pad;
    hi += pad;
    const below = view.spoilboard ? Math.min(view.spoilboard.thicknessMm, 6) : 2;
    const zTop = view.safeZMm + 1;
    const zBottom = -(stock.thicknessMm + below);
    const left = 8;
    const right = 76;
    const top = 14;
    const bottom = 18;
    const w = size.w - left - right;
    const h = size.h - top - bottom;
    const sx = w / (hi - lo);
    const sz = h / (zTop - zBottom);
    return {
      lo,
      hi,
      zTop,
      zBottom,
      left,
      top,
      w,
      h,
      sx,
      sz,
      /** How much Z is stretched against the horizontal axis. */
      stretch: sz / sx,
      X: (v: number) => left + (v - lo) * sx,
      Z: (z: number) => top + (zTop - z) * sz,
      stockLo: lo0,
      stockHi: hi0,
    };
  }, [view, axis, size]);

  const drawn = useMemo(() => {
    if (!view || !frame) return null;
    const { X, Z } = frame;
    const k = axis === 'x' ? 1 : 2;
    return view.tools.map((t, ti) => {
      const owner: (string | undefined)[] = [];
      for (const o of t.objects)
        for (const [a, b] of o.lines ?? []) for (let l = a; l <= b; l++) owner[l] = o.key;
      const normal: string[] = [];
      const hot: string[] = [];
      const rapid: string[] = [];
      const s = t.segments ?? [];
      for (let i = 0; i < s.length; i += 8) {
        const p = `M${X(s[i + k]!).toFixed(1)},${Z(s[i + 3]!).toFixed(1)}L${X(s[i + 3 + k]!).toFixed(1)},${Z(s[i + 6]!).toFixed(1)}`;
        if (s[i] === 0) {
          if (rapids) rapid.push(p);
          continue;
        }
        const key = owner[s[i + 7]!];
        (key && marked.has(key) ? hot : normal).push(p);
      }
      return {
        toolId: t.toolId,
        colour: TOOL_COLOURS[ti % TOOL_COLOURS.length]!,
        normal: normal.join(''),
        hot: hot.join(''),
        rapid: rapid.join(''),
        tabs: t.tabs.map((tab) => ({
          at: axis === 'x' ? tab.x : tab.y,
          topZ: tab.topZ,
          depth: t.depthMm,
        })),
      };
    });
  }, [view, frame, axis, rapids, marked]);

  const objects = view?.tools.flatMap((t) => t.objects.map((o) => ({ ...o, tool: t.name }))) ?? [];
  const multiTool = (view?.tools.length ?? 0) > 1;
  const failed = view?.tools.filter((t) => !t.ok) ?? [];
  const deepestMarked = objects
    .filter((o) => marked.has(o.key))
    .sort((a, b) => b.depthMm - a.depthMm)
    .slice(0, 3);

  return (
    <section
      aria-label="Side view"
      data-testid="cam-side-view"
      className="flex h-full min-h-0 border-t bg-panel text-xs"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b px-2 py-1">
          <span className="font-semibold">Side view</span>
          <div className="flex overflow-hidden rounded border" role="group" aria-label="Seen from">
            {(['x', 'y'] as const).map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={axis === a}
                className={cn(
                  'px-2 py-0.5',
                  axis === a ? 'bg-muted font-medium' : 'hover:bg-muted/60',
                )}
                onClick={() => setAxis(a)}
                title={
                  a === 'x'
                    ? 'Seen from the front: X to the right, Z up'
                    : 'Seen from the side: Y to the right, Z up'
                }
              >
                {a === 'x' ? 'Front (X)' : 'Side (Y)'}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={rapids} onChange={(e) => setRapids(e.target.checked)} />
            Rapids
          </label>
          {view && (
            <span className="text-muted-foreground" data-testid="cam-side-depth">
              Deepest cut <b className="text-foreground">{fmt(view.maxDepthMm)} mm</b>
              {view.deepestObject ? ` (${view.deepestObject.label})` : ''} on{' '}
              {fmt(view.stock.thicknessMm)} mm stock
              {view.throughStock ? ', cuts through' : ''}
            </span>
          )}
          {frame && frame.stretch > 1.5 && (
            <span
              className="ml-auto text-muted-foreground"
              title="Z is drawn taller than X/Y so the depths can be read"
            >
              Z ×{fmt(frame.stretch)}
            </span>
          )}
          {loading && (
            <span
              className={cn('text-muted-foreground', !(frame && frame.stretch > 1.5) && 'ml-auto')}
            >
              updating…
            </span>
          )}
        </div>
        <div ref={box} className="relative min-h-0 flex-1">
          {error && !view && <p className="p-2 text-destructive">{error}</p>}
          {failed.map((t) => (
            <p
              key={t.toolId}
              className="absolute left-2 top-1 z-10 rounded bg-panel/90 px-1 text-destructive"
            >
              {t.name}: {t.error}
            </p>
          ))}
          {view && frame && drawn && (
            <svg
              width={size.w}
              height={size.h}
              className="absolute inset-0 select-none"
              onMouseMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setCursor({ px: e.clientX - r.left, py: e.clientY - r.top });
              }}
              onMouseLeave={() => setCursor(null)}
            >
              <defs>
                <pattern
                  id="side-spoil"
                  width="6"
                  height="6"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <line x1="0" y1="0" x2="0" y2="6" stroke="oklch(0.75 0 0)" strokeWidth="1" />
                </pattern>
              </defs>
              {/* Spoilboard under the workpiece, its allowance dashed. */}
              {view.spoilboard && (
                <>
                  <rect
                    x={frame.left}
                    y={frame.Z(-view.stock.thicknessMm)}
                    width={frame.w}
                    height={frame.Z(frame.zBottom) - frame.Z(-view.stock.thicknessMm)}
                    fill="url(#side-spoil)"
                  />
                  <line
                    x1={frame.left}
                    x2={frame.left + frame.w}
                    y1={frame.Z(-view.stock.thicknessMm - view.spoilboard.cutThroughAllowanceMm)}
                    y2={frame.Z(-view.stock.thicknessMm - view.spoilboard.cutThroughAllowanceMm)}
                    stroke="oklch(0.6 0.12 30)"
                    strokeDasharray="4 3"
                  />
                </>
              )}
              {/* The workpiece. */}
              <rect
                data-testid="cam-side-stock"
                x={frame.X(frame.stockLo)}
                y={frame.Z(0)}
                width={frame.X(frame.stockHi) - frame.X(frame.stockLo)}
                height={frame.Z(-view.stock.thicknessMm) - frame.Z(0)}
                fill="oklch(0.97 0.02 85)"
                stroke="oklch(0.6 0.03 85)"
              />
              {/* Safety height. */}
              <line
                x1={frame.left}
                x2={frame.left + frame.w}
                y1={frame.Z(view.safeZMm)}
                y2={frame.Z(view.safeZMm)}
                stroke="oklch(0.7 0 0)"
                strokeDasharray="2 3"
              />
              {/* Deepest cut. */}
              <line
                x1={frame.left}
                x2={frame.left + frame.w}
                y1={frame.Z(-view.maxDepthMm)}
                y2={frame.Z(-view.maxDepthMm)}
                stroke={HIGHLIGHT}
                strokeWidth={0.75}
                opacity={0.6}
              />
              <g fill="none" strokeLinejoin="round">
                {drawn.map((d) => (
                  <g key={d.toolId}>
                    <path
                      d={d.rapid}
                      stroke="oklch(0.55 0.15 25)"
                      strokeWidth={0.6}
                      strokeDasharray="3 2"
                      opacity={0.7}
                    />
                    <path
                      d={d.normal}
                      stroke={d.colour}
                      strokeWidth={0.9}
                      opacity={marked.size ? 0.25 : 0.85}
                    />
                    <path
                      d={d.hot}
                      stroke={HIGHLIGHT}
                      strokeWidth={1.4}
                      data-testid="cam-side-marked"
                    />
                  </g>
                ))}
              </g>
              {/* Tabs: the bridge each leaves standing, from its top down to the cut. */}
              {drawn.flatMap((d) =>
                d.tabs.map((t, i) => (
                  <rect
                    key={`${d.toolId}-${i}`}
                    data-testid="cam-side-tab"
                    x={frame.X(t.at) - 2}
                    y={frame.Z(t.topZ)}
                    width={4}
                    height={Math.max(2, frame.Z(-t.depth) - frame.Z(t.topZ))}
                    fill={TAB}
                    opacity={0.85}
                  >
                    <title>Tab, top {fmt(-t.topZ)} mm deep</title>
                  </rect>
                )),
              )}
              {/* Depth scale on the right. */}
              <g fontSize={10} fill="currentColor">
                {/* Most important first: a label too close to an earlier one is left out. */}
                {[
                  { z: -view.maxDepthMm, text: `Max −${fmt(view.maxDepthMm)}`, colour: HIGHLIGHT },
                  ...deepestMarked.map((o) => ({
                    z: -o.depthMm,
                    text: `−${fmt(o.depthMm)}`,
                    colour: HIGHLIGHT,
                  })),
                  { z: 0, text: 'Top 0', colour: 'oklch(0.45 0 0)' },
                  {
                    z: -view.stock.thicknessMm,
                    text: `Bottom −${fmt(view.stock.thicknessMm)}`,
                    colour: 'oklch(0.45 0 0)',
                  },
                  {
                    z: view.safeZMm,
                    text: `Safe Z ${fmt(view.safeZMm)}`,
                    colour: 'oklch(0.5 0 0)',
                  },
                ]
                  .filter(
                    (l, i, all) =>
                      all.findIndex((m) => Math.abs(frame.Z(m.z) - frame.Z(l.z)) < 10) === i,
                  )
                  .map((l) => (
                    <text
                      key={l.text}
                      x={frame.left + frame.w + 4}
                      y={frame.Z(l.z) + 3.5}
                      fill={l.colour}
                    >
                      {l.text}
                    </text>
                  ))}
              </g>
              {/* Readout under the mouse. */}
              {cursor && cursor.px >= frame.left && cursor.px <= frame.left + frame.w && (
                <g pointerEvents="none">
                  <line
                    x1={cursor.px}
                    x2={cursor.px}
                    y1={frame.top}
                    y2={frame.top + frame.h}
                    stroke="oklch(0.6 0 0)"
                    strokeWidth={0.5}
                  />
                  <line
                    x1={frame.left}
                    x2={frame.left + frame.w}
                    y1={cursor.py}
                    y2={cursor.py}
                    stroke="oklch(0.6 0 0)"
                    strokeWidth={0.5}
                  />
                  <text
                    x={cursor.px + 4}
                    y={frame.top + frame.h + 12}
                    fontSize={10}
                    fill="currentColor"
                    data-testid="cam-side-readout"
                  >
                    {axis.toUpperCase()} {fmt(frame.lo + (cursor.px - frame.left) / frame.sx)} · Z{' '}
                    {fmt(frame.zTop - (cursor.py - frame.top) / frame.sz)} mm
                  </text>
                </g>
              )}
            </svg>
          )}
        </div>
      </div>
      {/* Every object with its depth: a click selects it in the drawing. */}
      <div className="flex w-72 shrink-0 flex-col border-l">
        <div className="border-b px-2 py-1 font-semibold">Depth per object</div>
        <ul className="min-h-0 flex-1 overflow-y-auto" data-testid="cam-side-objects">
          {objects.map((o) => (
            <li key={`${o.tool}-${o.key}`}>
              <button
                type="button"
                data-key={o.key}
                className={cn(
                  'flex w-full items-baseline gap-2 px-2 py-0.5 text-left hover:bg-muted',
                  marked.has(o.key) && 'bg-muted font-medium',
                )}
                onMouseEnter={() => {
                  setRowHover(o.key);
                  onHover(o.key);
                }}
                onMouseLeave={() => {
                  setRowHover(null);
                  onHover(null);
                }}
                onClick={(e) => onSelect(o.key, e.shiftKey || e.ctrlKey || e.metaKey)}
                title={
                  o.tabs
                    ? `${o.tabs} tabs, their top ${fmt(o.tabTopDepthMm ?? 0)} mm deep`
                    : undefined
                }
              >
                <span className="min-w-0 flex-1 truncate">
                  {o.label}
                  {multiTool && <span className="text-muted-foreground"> · {o.tool}</span>}
                </span>
                <span className="tabular-nums">{fmt(o.depthMm)} mm</span>
                {o.through && <span className="text-destructive">through</span>}
                {o.tabs > 0 && (
                  <span className="text-amber-700" aria-label={`${o.tabs} tabs`}>
                    {o.tabs}×▮
                  </span>
                )}
              </button>
            </li>
          ))}
          {view && objects.length === 0 && (
            <li className="px-2 py-1 text-muted-foreground">Nothing is cut yet.</li>
          )}
        </ul>
      </div>
    </section>
  );
}
