import { AlertTriangle, ImagePlus, ImageIcon, Lightbulb, RefreshCw, RotateCcw, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/envisix/components/ui/button';
import { Input, Label } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { cn } from '@/envisix/lib/utils';
import { useStore } from '@/envisix/state/store';
import { ALL_MODES, MODE_HINT, MODE_LABEL, THROUGH, type Artwork, type Mode, type Shape } from '@/envisix/components/artwork/model';
import { CutOrder, CutThrough, PlaceShapes, CuttingOverrides, LayerModes, PathOptions, fmt, mergeGeometry } from '@/envisix/components/artwork/cutting-controls';
import { ToolpathLayer, useToolpath } from '@/envisix/components/artwork/toolpath-view';
import { ModePatterns, ShapePath, Swatch } from '@/envisix/components/artwork/shape-view';
import { useImageOpen } from '@/envisix/components/artwork/use-image-open';
import { useZoomPan } from '@/envisix/components/artwork/zoom';

export function ArtworkPanel() {
  const { artwork: signal, state, act, jobs } = useStore();
  const navigate = useNavigate();
  const [data, setData] = useState<Artwork | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [depthDraft, setDepthDraft] = useState<string | null>(null);
  const [widthDraft, setWidthDraft] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [showPath, setShowPath] = useState(false);
  const [placing, setPlacing] = useState<'tabs' | 'start' | 'zero' | null>(null);
  /** Earlier mode sets of this artwork (GUI changes), newest last — for Undo. */
  const [history, setHistory] = useState<{ artworkId: string; modes: Mode[] }[]>([]);
  const tool = state?.workspace.installedTool ?? null;
  const workpiece = state?.workspace.workpiece;
  const image = useImageOpen();

  const [reloadTick, setReloadTick] = useState(0);
  const load = useCallback(() => setReloadTick((t) => t + 1), []);

  // Reload when the artwork changes (GUI or agent), the tool / workpiece changes, or on demand.
  useEffect(() => {
    let cancelled = false;
    api
      .action<Artwork>('get_artwork', {
        includeGeometry: true,
        ...(signal.id ? { artworkId: signal.id } : {}),
      })
      .then(
        (a) => {
          if (cancelled) return;
          setData(a);
          setMissing(false);
        },
        () => {
          if (cancelled) return;
          setData(null);
          setMissing(true);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [
    signal.id,
    signal.revision,
    reloadTick,
    tool?.id,
    tool?.angleDeg,
    tool?.tipDiameterMm,
    workpiece,
  ]);

  const vbit = data?.tool.type === 'v-bit' && Boolean(data.tool.angleDeg);
  const depth = data?.depthMm ?? null;
  const groove = useMemo(() => {
    if (!data) return 0;
    if (!vbit) return data.tool.diameterMm;
    const k = Math.tan((((data.tool.angleDeg ?? 90) / 2) * Math.PI) / 180);
    return Math.min(data.tool.diameterMm, (data.tool.tipDiameterMm ?? 0) + 2 * (depth ?? 0) * k);
  }, [data, vbit, depth]);

  // The whole drawing with room around it, so a zero point can be placed outside the shapes.
  const widthMm = data?.widthMm ?? 100;
  const heightMm = data?.heightMm ?? 100;
  const zoomBase = useMemo(() => {
    const pad = Math.max(groove, 2, 0.15 * Math.max(widthMm, heightMm));
    return { x: -pad, y: -pad, w: widthMm + 2 * pad, h: heightMm + 2 * pad };
  }, [groove, widthMm, heightMm]);
  // While placing a zero point, tabs or a start, the left button clicks and never pans.
  const zoom = useZoomPan(zoomBase, data?.artworkId ?? '', !placing);

  const revisionId = jobs.find((j) => j.id === data?.jobId)?.currentRevision?.id ?? null;
  const toolpath = useToolpath(revisionId, showPath, data);

  if (missing || !data) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
        {...image.dropProps}
      >
        {image.element}
        <ImageIcon className="size-8" />
        <p>
          Open or drop a logo (PNG/JPEG) or a DXF drawing, or paste an image in the chat and ask to
          engrave it. Its shapes appear here: engrave them (outline, pocket, V-carve), or cut them
          out of the stock as parts with tabs.
        </p>
        <div className="flex gap-2">
          <Button size="sm" disabled={image.loading} onClick={image.choose}>
            <ImagePlus /> Open image or DXF…
          </Button>
        </div>
      </div>
    );
  }

  const update = async (change: Record<string, unknown>, done?: string) => {
    setBusy(true);
    await act(async () => {
      const a = await api.action<Artwork>('update_artwork', {
        artworkId: data.artworkId,
        ...change,
      });
      setData((d) => (d ? { ...a, shapes: mergeGeometry(a.shapes, d.shapes) } : d));
      return a;
    }, done);
    // Moving, turning, copying and resizing change the outlines: fetch them again.
    if (['copies', 'layout', 'widthMm'].some((k) => k in change)) load();
    setBusy(false);
  };

  const dxf = data.source === 'dxf';
  const order: Mode[] = vbit
    ? ['vcarve', 'outline', 'pocket', 'skip']
    : dxf
      ? ['part', 'part-open', 'cutout', 'outline', 'pocket', 'drill', 'skip']
      : ['outline', 'pocket', 'drill', 'skip'];
  const through = data.shapes.some((x) => THROUGH.includes(x.mode));
  const spoilboard = workpiece?.spoilboard ?? null;
  const legendModes = ALL_MODES.filter(
    (m) =>
      (dxf || !THROUGH.includes(m) || data.shapes.some((x) => x.mode === m)) &&
      (m !== 'vcarve' || vbit || !dxf),
  );
  const nextMode = (mode: Mode) => order[(order.indexOf(mode) + 1) % order.length]!;
  const undoable = history.filter((h) => h.artworkId === data.artworkId);

  /** Mode changes remember the previous modes so they can be undone. */
  const changeModes = (change: Record<string, unknown>) => {
    const before = data.shapes.map((x) => x.mode);
    setHistory((h) => [...h.slice(-49), { artworkId: data.artworkId, modes: before }]);
    void update(change);
  };
  /** Click on the canvas while placing tabs: the click becomes a tab centre of the part under it. */
  const placeTab = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (!placing) return;
    const starting = placing === 'start';
    const svg = e.currentTarget;
    const m = svg.getScreenCTM();
    if (!m) return;
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const x = Math.round(at.x * 100) / 100;
    const y = Math.round((data.heightMm - at.y) * 100) / 100;
    if (placing === 'zero') {
      // X0 Y0 anywhere in the drawing (Estlcam "Nullpunkt").
      setPlacing(null);
      void update({ originPoint: [x, y] });
      return;
    }
    const hit = data.shapes
      .filter(
        (s) =>
          (starting ? s.mode !== 'skip' && s.mode !== 'vcarve' : THROUGH.includes(s.mode)) &&
          x >= s.bounds[0] &&
          x <= s.bounds[2] &&
          y >= s.bounds[1] &&
          y <= s.bounds[3],
      )
      .sort(
        (a, b) =>
          (a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1]) -
          (b.bounds[2] - b.bounds[0]) * (b.bounds[3] - b.bounds[1]),
      )[0];
    if (!hit) return;
    if (starting) void update({ startPoints: { [hit.index]: [[x, y]] } });
    else void update({ tabPoints: { [hit.index]: [...(data.tabPoints[hit.index] ?? []), [x, y]] } });
  };
  const clearTabs = () =>
    void update({ tabPoints: Object.fromEntries(Object.keys(data.tabPoints).map((k) => [k, []])) });
  const cycle = (shape: Shape) => changeModes({ modes: { [shape.index]: nextMode(shape.mode) } });
  const undo = () => {
    const last = undoable[undoable.length - 1];
    if (!last) return;
    setHistory((h) => h.filter((x) => x !== last));
    void update({ modes: Object.fromEntries(last.modes.map((m, i) => [String(i), m])) });
  };
  const reset = () => changeModes({ allModes: data.defaultMode });
  const counts = Object.fromEntries(
    ALL_MODES.map((m) => [m, data.shapes.filter((x) => x.mode === m).length]),
  ) as Record<Mode, number>;
  const hovered = hover === null ? null : (data.shapes[hover] ?? null);

  const createJob = async (group?: 'vcarve' | 'through') => {
    setBusy(true);
    const depthValue = depthDraft !== null ? Number(depthDraft) : depth;
    const r = await act(
      () =>
        api.action<{ validation: { ok: boolean } }>('create_engraving_job', {
          artworkId: data.artworkId,
          ...(group ? { group } : {}),
          ...(depthValue ? { depthMm: depthValue } : {}),
        }),
      data.jobId ? 'Job updated' : 'Job created',
    );
    if (r) {
      setDepthDraft(null);
      load();
    }
    setBusy(false);
  };

  const warnings = data.shapes.filter((s) => s.notes.length > 0);

  return (
    <div
      className="grid min-h-full gap-3 p-3 text-sm outline-none xl:grid-cols-[minmax(0,1fr)_320px]"
      aria-label="Artwork"
      tabIndex={-1}
      {...image.dropProps}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && undoable.length) {
          e.preventDefault();
          undo();
        }
      }}
    >
      <div className="flex min-w-0 flex-col gap-3 *:shrink-0">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 truncate font-semibold" title={data.name}>
          {data.name}
        </h3>
        <span className="font-mono text-xs text-muted-foreground">
          {data.widthMm} × {data.heightMm} mm · {data.shapes.length} shapes
        </span>
        <label className="flex items-center gap-1 text-xs" title="Where X0 Y0 of the job lies (Nullpunkt). Set the machine's work zero at that point.">
          <span className="text-muted-foreground">X0 Y0</span>
          <select
            data-testid="artwork-origin"
            className="h-7 rounded-md border bg-background px-1 text-xs"
            disabled={busy}
            value={placing === 'zero' ? 'click' : (data.origin ?? 'stock')}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'click') return setPlacing('zero');
              setPlacing(null);
              void update({ origin: v });
            }}
          >
            <option value="stock">Workpiece corner (drawing centred)</option>
            <option value="front-left">Drawing front-left</option>
            <option value="centre">Drawing centre</option>
            {data.origin === 'point' && <option value="point">Clicked point</option>}
            <option value="click">Click in the drawing…</option>
          </select>
        </label>
        <Button
          size="sm"
          variant={placing === 'tabs' ? 'secondary' : 'ghost'}
          disabled={data.tabs.count <= 0 || !data.shapes.some((s) => THROUGH.includes(s.mode))}
          aria-pressed={placing === 'tabs'}
          onClick={() => setPlacing((v) => (v === 'tabs' ? null : 'tabs'))}
          title="Click on a part to put a tab there. Without a tab the tabs sit evenly spaced."
        >
          Place tabs
        </Button>
        <Button
          size="sm"
          variant={placing === 'start' ? 'secondary' : 'ghost'}
          aria-pressed={placing === 'start'}
          onClick={() => setPlacing((v) => (v === 'start' ? null : 'start'))}
          title="Click on a shape to make its contours start at the corner nearest to the click."
        >
          Set start
        </Button>
        {placing === 'tabs' && Object.keys(data.tabPoints).length > 0 && (
          <Button size="sm" variant="ghost" onClick={clearTabs} title="Back to evenly spaced tabs">
            Clear tabs
          </Button>
        )}
        <Button
          size="sm"
          variant={showPath ? 'secondary' : 'ghost'}
          disabled={!revisionId}
          aria-pressed={showPath}
          onClick={() => setShowPath((v) => !v)}
          title={
            revisionId
              ? 'Show the tool centre lines, cutting direction and rapids of the job'
              : 'Create the job first to see its toolpath'
          }
        >
          Toolpath
        </Button>
        {image.element}
        <Button
          size="sm"
          variant="ghost"
          disabled={image.loading}
          onClick={image.choose}
          aria-label="Open another image"
          title="Open another image (or drop one here)"
        >
          <ImagePlus className="size-3.5" />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => load()} aria-label="Reload">
          <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
        </Button>
      </div>

      {(data.origin === 'point' || placing === 'zero') && (
        <ZeroPointFields
          zero={data.zeroMm ?? [0, 0]}
          placing={placing === 'zero'}
          busy={busy}
          onSet={(point) => {
            setPlacing(null);
            void update({ originPoint: point });
          }}
        />
      )}
      <div className="relative rounded border bg-[oklch(0.86_0.06_75)] p-1">
        <div className="absolute right-2 top-2 z-10 flex gap-1" aria-label="Zoom">
          <Button size="sm" variant="outline" className="h-6 px-2" onClick={zoom.zoomIn} aria-label="Zoom in">
            +
          </Button>
          <Button size="sm" variant="outline" className="h-6 px-2" onClick={zoom.zoomOut} aria-label="Zoom out">
            −
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2"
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
            'block h-[45vh] min-h-56 w-full touch-none select-none',
            placing ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing',
          )}
          onClick={placeTab}
          {...zoom.handlers}
          role="img"
          aria-label="Artwork shapes and cutting modes"
        >
          <ModePatterns size={Math.max(0.8, data.widthMm / 150)} />
          {/* SVG Y points down; the drawing uses Y up. */}
          <g transform={`translate(0 ${data.heightMm}) scale(1 -1)`}>
            {data.shapes.map((s) => (
              <ShapePath
                key={s.index}
                shape={s}
                groove={groove}
                highlighted={hover === s.index}
                onClick={() => !placing && cycle(s)}
                onHover={(h) => setHover(h ? s.index : null)}
              />
            ))}
            {/* The job's X0 Y0 (Nullpunkt). */}
            {data.zeroMm && (
              <g
                data-testid="artwork-zero"
                stroke="oklch(0.55 0.2 25)"
                strokeWidth={Math.max(0.3, data.widthMm / 300)}
                pointerEvents="none"
              >
                <line
                  x1={data.zeroMm[0] - Math.max(3, data.widthMm / 30)}
                  x2={data.zeroMm[0] + Math.max(3, data.widthMm / 30)}
                  y1={data.zeroMm[1]}
                  y2={data.zeroMm[1]}
                />
                <line
                  x1={data.zeroMm[0]}
                  x2={data.zeroMm[0]}
                  y1={data.zeroMm[1] - Math.max(3, data.widthMm / 30)}
                  y2={data.zeroMm[1] + Math.max(3, data.widthMm / 30)}
                />
                <title>X0 Y0</title>
              </g>
            )}
            {/* Every tab where the toolpath leaves it standing (evenly spaced or placed). */}
            {(data.tabMarks ?? []).map((t, i) => (
              <circle
                key={`tab-${i}`}
                data-testid="tab-mark"
                cx={t.x}
                cy={t.y}
                r={Math.max(1, data.tabs.widthMm / 2)}
                fill="oklch(0.8 0.16 75 / 0.85)"
                stroke="oklch(0.45 0.12 60)"
                strokeWidth={Math.max(0.3, data.widthMm / 400)}
                pointerEvents="none"
              >
                <title>{`Tab: ${data.tabs.widthMm} mm wide, ${data.tabs.heightMm} mm high`}</title>
              </circle>
            ))}
            {/* Where the operator clicked while placing tabs. */}
            {placing === 'tabs' &&
              Object.values(data.tabPoints)
                .flat()
                .map(([x, y], i) => (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={Math.max(0.6, groove * 0.3)}
                    fill="oklch(0.62 0.17 250)"
                    stroke="white"
                    strokeWidth={0.3}
                    pointerEvents="none"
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
                  strokeWidth={0.4}
                  pointerEvents="none"
                />
              ))}
            {showPath && toolpath && (
              <ToolpathLayer preview={toolpath} origin={data.originMm} groove={groove} />
            )}
          </g>
        </svg>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" aria-label="Legend">
        {legendModes.map((m) => (
          <span
            key={m}
            className={cn('flex items-center gap-1', m === 'vcarve' && !vbit && 'opacity-40')}
            title={MODE_HINT[m]}
          >
            <Swatch mode={m} />
            {MODE_LABEL[m]} <span className="font-mono text-muted-foreground">{counts[m]}</span>
          </span>
        ))}
        <span className="ml-auto flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || undoable.length === 0}
            onClick={undo}
            title="Undo the last mode change (Ctrl+Z)"
          >
            <Undo2 className="size-3.5" /> Undo
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={reset}
            title={`Back to the start: every shape ${MODE_LABEL[data.defaultMode]}`}
          >
            <RotateCcw className="size-3.5" /> Reset
          </Button>
        </span>
      </div>
      <p className="min-h-8 rounded bg-muted px-2 py-1 text-[11px]" aria-live="polite">
        {hovered ? (
          <>
            <span className="font-semibold">{hovered.label}</span>: {MODE_LABEL[hovered.mode]} —{' '}
            {MODE_HINT[hovered.mode]}. Click →{' '}
            <span className="font-semibold">{MODE_LABEL[nextMode(hovered.mode)]}</span>
          </>
        ) : (
          <>
            Click a shape to switch it: {order.map((m) => MODE_LABEL[m]).join(' → ')} → back to{' '}
            {MODE_LABEL[order[0]!]}. Nothing is added or deleted; every shape stays in the artwork.
            Undo with Ctrl+Z. Outline grooves are drawn {fmt(groove)} mm wide (the real groove).
          </>
        )}
      </p>

      <details open className="rounded border" data-testid="shape-table">
        <summary className="cursor-pointer px-2 py-1 text-xs font-semibold">
          Shapes ({data.shapes.length})
        </summary>
        <div className="max-h-56 overflow-auto px-2 pb-2">
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="font-medium">Shape</th>
            <th className="font-medium">Stroke</th>
            <th className="font-medium">Mode</th>
          </tr>
        </thead>
        <tbody>
          {data.shapes.map((s) => (
            <tr
              key={s.index}
              className={cn('border-t align-top', hover === s.index && 'bg-muted')}
              onMouseEnter={() => setHover(s.index)}
              onMouseLeave={() => setHover(null)}
            >
              <td className="py-1 pr-1">
                {s.label}
                {s.notes.map((n) => (
                  <div key={n} className="flex gap-1 text-warn">
                    <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                    {n}
                  </div>
                ))}
              </td>
              <td className="py-1 pr-1 font-mono">{fmt(s.strokeWidthMm)}</td>
              <td className="py-1">
                <select
                  aria-label={`Mode of ${s.label}`}
                  className="rounded border bg-background px-1 py-0.5"
                  value={s.mode}
                  disabled={busy}
                  onChange={(e) => changeModes({ modes: { [s.index]: e.target.value } })}
                >
                  {ALL_MODES.filter((m) => dxf || !THROUGH.includes(m) || m === s.mode).map((m) => (
                    <option
                      key={m}
                      value={m}
                      disabled={(m === 'vcarve' && !vbit) || (THROUGH.includes(m) && vbit)}
                      title={MODE_HINT[m]}
                    >
                      {MODE_LABEL[m]}
                      {m === s.suggestedMode ? ' ★' : ''}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
        </div>
      </details>
      </div>
      <div className="flex min-w-0 flex-col gap-3 *:shrink-0">
      <div className="flex flex-wrap gap-1.5">
        {dxf && !vbit && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => changeModes({ allModes: 'part' })}
            title={MODE_HINT.part}
          >
            All parts
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => changeModes({ allModes: 'outline' })}
        >
          All outline
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => changeModes({ allModes: 'pocket' })}
        >
          All pocket
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !vbit}
          title={vbit ? undefined : 'Install a V-bit (Tools) to V-carve'}
          onClick={() => changeModes({ allModes: 'vcarve' })}
        >
          All V-carve
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => changeModes({ useSuggestions: true })}
        >
          <Lightbulb className="size-3.5" /> Suggested
        </Button>
      </div>

      {through && (
        <CutThrough
          tabs={data.tabs}
          overcutMm={data.overcutMm}
          spoilboard={spoilboard}
          thicknessMm={workpiece?.thicknessMm ?? null}
          busy={busy}
          onChange={(change) => void update(change)}
          onOpenWorkpiece={() => navigate('/workshop')}
        />
      )}

      <div className="grid grid-cols-2 gap-2">
        <div className={cn('space-y-0.5', !data.depthRequired && 'opacity-50')}>
          <Label htmlFor="artwork-depth">
            {vbit ? 'Max depth (mm)' : data.depthRequired ? 'Depth (mm)' : 'Engraving depth (mm)'}
          </Label>
          <Input
            id="artwork-depth"
            className="font-mono"
            inputMode="decimal"
            placeholder="choose"
            value={depthDraft ?? depth ?? ''}
            onChange={(e) => setDepthDraft(e.target.value)}
            onBlur={() => {
              const v = Number(depthDraft);
              if (depthDraft !== null && v > 0)
                void update({ depthMm: v }).then(() => setDepthDraft(null));
            }}
          />
          {vbit && (
            <button
              type="button"
              className="text-[11px] text-primary hover:underline"
              onClick={() => void update({ depthMm: data.suggestedDepthMm })}
            >
              Suggested: {fmt(data.suggestedDepthMm)} mm
            </button>
          )}
        </div>
        <div className="space-y-0.5">
          <Label htmlFor="artwork-width">Width (mm, max {data.maxWidthMm})</Label>
          <Input
            id="artwork-width"
            className="font-mono"
            inputMode="decimal"
            value={widthDraft ?? data.widthMm}
            onChange={(e) => setWidthDraft(e.target.value)}
            onBlur={() => {
              const v = Number(widthDraft);
              if (widthDraft !== null && v > 0)
                void update({ widthMm: v }).then(() => setWidthDraft(null));
            }}
          />
        </div>
      </div>

      {tool && (
        <CuttingOverrides
          artwork={data}
          tool={tool}
          material={workpiece?.material ?? null}
          busy={busy}
          onChange={(change) => void update(change)}
        />
      )}

      <LayerModes artwork={data} busy={busy} onChange={(change) => void update(change)} />

      {data.toolPlan.needsTwoTools && (
        <p
          className="rounded border bg-warn-surface p-2 text-xs text-warn-ink"
          role="status"
          aria-label="Two tools needed"
        >
          This drawing needs two tools: a V-bit for the {data.toolPlan.vbitShapes} V-carved shapes and
          a flat end mill for the other {data.toolPlan.flatShapes} that are cut. One job runs with one
          tool. Create one job per tool, run the first, change the tool, then run the second.
          <span className="mt-1.5 flex gap-2">
            {(['vcarve', 'through'] as const).map((g) => (
              <button
                key={g}
                type="button"
                className="rounded border bg-background px-2 py-1 text-xs font-medium disabled:opacity-40"
                disabled={busy}
                onClick={() => void createJob(g)}
              >
                {data.groupJobs[g] ? 'Update' : 'Create'} {g === 'vcarve' ? 'V-carve' : 'cut-out'} job
              </button>
            ))}
          </span>
        </p>
      )}
      <PlaceShapes artwork={data} busy={busy} onChange={(c) => void update(c)} />
      <CutOrder artwork={data} busy={busy} onChange={(c) => void update(c)} />
      <PathOptions
        direction={data.direction}
        rampMm={data.rampMm}
        leadInMm={data.leadInMm}
        arcs={data.arcs}
        busy={busy}
        onChange={(change) => void update(change)}
      />

      <div className="rounded border px-2 py-1.5 text-xs">
        <span className="text-muted-foreground">Tool: </span>
        {tool?.name ?? '—'}
        {vbit
          ? ` · ${fmt(data.tool.angleDeg ?? 0)}° · tip ${fmt(data.tool.tipDiameterMm ?? 0)} mm`
          : ` · Ø${fmt(data.tool.diameterMm)} mm`}
        <button
          type="button"
          className="ml-2 text-primary hover:underline"
          onClick={() => navigate('/workshop')}
        >
          change
        </button>
      </div>

      {data.recommendations.length > 0 && (
        <ul className="space-y-1 rounded border border-primary/40 bg-primary/5 p-2 text-xs">
          {data.recommendations.map((r) => (
            <li key={r} className="flex gap-1.5">
              <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-primary" />
              {r}
            </li>
          ))}
        </ul>
      )}


      <div className="sticky bottom-0 mt-auto flex items-center gap-2 border-t bg-panel pt-2">
        <span className="flex-1 text-xs text-muted-foreground">
          {warnings.length > 0 ? `${warnings.length} shapes with notes` : 'No notes'}
          {data.jobId ? ' · job linked' : ''}
        </span>
        <Button
          size="sm"
          disabled={
            busy ||
            (data.depthRequired && !(depthDraft ? Number(depthDraft) > 0 : depth)) ||
            (through && !spoilboard)
          }
          title={
            through && !spoilboard
              ? 'Cutting through needs a spoilboard (Tools)'
              : undefined
          }
          onClick={() => void createJob()}
        >
          {data.jobId ? 'Update job' : 'Create job'}
        </Button>
      </div>
      </div>
    </div>
  );
}

/**
 * X0 Y0 typed in drawing millimetres (0 0 = the drawing's front-left corner), for a zero point
 * outside the shapes or one that must sit exactly.
 */
function ZeroPointFields({
  zero,
  placing,
  busy,
  onSet,
}: {
  zero: [number, number];
  placing: boolean;
  busy: boolean;
  onSet(point: [number, number]): void;
}) {
  const [draft, setDraft] = useState<[string, string] | null>(null);
  const shown = draft ?? [String(zero[0]), String(zero[1])];
  const commit = () => {
    if (!draft) return;
    const x = Number(draft[0].replace(',', '.'));
    const y = Number(draft[1].replace(',', '.'));
    setDraft(null);
    if (Number.isFinite(x) && Number.isFinite(y)) onSet([x, y]);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="zero-point-fields">
      <span className="text-muted-foreground">
        {placing ? 'Click in the drawing, or type: ' : ''}X0 Y0 at
      </span>
      {(['X', 'Y'] as const).map((axis, i) => (
        <label key={axis} className="flex items-center gap-1">
          {axis}
          <Input
            className="h-7 w-20 font-mono"
            inputMode="decimal"
            disabled={busy}
            value={shown[i]}
            onChange={(e) => {
              const next: [string, string] = [...shown] as [string, string];
              next[i] = e.target.value;
              setDraft(next);
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
            }}
          />
        </label>
      ))}
      <span className="text-muted-foreground">
        mm in the drawing (0 0 = its front-left corner; negative = left of or in front of it)
      </span>
    </div>
  );
}
