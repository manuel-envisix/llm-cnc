import {
  AlertTriangle,
  ImagePlus,
  ImageIcon,
  Lightbulb,
  RefreshCw,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import { cuttingData } from '@envisix/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { Input, Label } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { cn } from '@/envisix/lib/utils';
import { useStore } from '@/envisix/state/store';

type Mode = 'outline' | 'pocket' | 'vcarve' | 'skip' | 'part' | 'part-open' | 'cutout';
/** Modes that cut through the stock (need a spoilboard). */
const THROUGH: readonly Mode[] = ['part', 'part-open', 'cutout'];
const ENGRAVE_MODES: readonly Mode[] = ['outline', 'pocket', 'vcarve', 'skip'];
const ALL_MODES: readonly Mode[] = ['part', 'part-open', 'cutout', ...ENGRAVE_MODES];

interface Tabs {
  count: number;
  widthMm: number;
  heightMm: number;
}

interface Shape {
  index: number;
  label: string;
  mode: Mode;
  suggestedMode: Mode;
  strokeWidthMm: number;
  maxWidthMm: number;
  minGapMm: number | null;
  pocketLossPercent: number;
  vcarveFullDepthMm: number | null;
  holes: number;
  notes: string[];
  bounds: [number, number, number, number];
  loops: [number, number][][];
}

interface Artwork {
  artworkId: string;
  name: string;
  jobId: string | null;
  widthMm: number;
  heightMm: number;
  maxWidthMm: number;
  depthMm: number | null;
  depthChosen: boolean;
  suggestedDepthMm: number;
  tool: { type: string; diameterMm: number; angleDeg?: number; tipDiameterMm?: number };
  defaultMode: Mode;
  recommendations: string[];
  shapes: Shape[];
  source: 'image' | 'dxf';
  tabs: Tabs;
  overcutMm: number;
  depthRequired: boolean;
  /** Job overrides; null = the tool and material setting. */
  depthPerPassMm?: number | null;
  feedRateMmPerMin?: number | null;
}

const MODE_LABEL: Record<Mode, string> = {
  outline: 'Outline',
  pocket: 'Pocket',
  vcarve: 'V-carve',
  skip: 'Skip',
  part: 'Part',
  'part-open': 'Part, holes as contour',
  cutout: 'Cut-out',
};
const MODE_HINT: Record<Mode, string> = {
  outline: 'Tool centre follows the line',
  pocket: 'Inside cleared, exact edge',
  vcarve: 'V-bit, depth follows the width, sharp corners',
  skip: 'Not cut',
  part: 'Cut out through the stock: outside with tabs, holes milled out first (nothing comes loose)',
  'part-open': 'Cut out with tabs; holes only along their edge (faster, the waste falls out)',
  cutout: 'Removed from the stock: cut inside the edge, with tabs',
};

const IMAGE_TYPES = ['image/png', 'image/jpeg'];
const isDxf = (file: File) => /\.dxf$/i.test(file.name);

/** Reads a PNG/JPEG file as base64 (without the data: prefix). */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

/** Load a logo from disk (button or drag & drop), the same action the chat uses for pasted images. */
function useImageOpen() {
  const { act, notify } = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const open = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (isDxf(file)) {
        if (file.size > 10_000_000) {
          notify('error', 'The DXF file is larger than 10 MB.');
          return;
        }
        setLoading(true);
        try {
          const dxf = await file.text();
          const name =
            file.name
              .replace(/\.[^.]+$/, '')
              .trim()
              .slice(0, 100) || 'Drawing';
          await act(() => api.action('stage_engraving_artwork', { name, dxf }), `Opened ${name}`);
        } finally {
          setLoading(false);
        }
        return;
      }
      if (!IMAGE_TYPES.includes(file.type)) {
        notify('error', 'Choose a PNG or JPEG image, or a DXF drawing.');
        return;
      }
      if (file.size > 8_000_000) {
        notify('error', 'The image is larger than 8 MB.');
        return;
      }
      setLoading(true);
      try {
        const image = await readBase64(file);
        const name =
          file.name
            .replace(/\.[^.]+$/, '')
            .trim()
            .slice(0, 100) || 'Logo';
        await act(() => api.action('stage_engraving_artwork', { name, image }), `Traced ${name}`);
      } finally {
        setLoading(false);
      }
    },
    [act, notify],
  );
  const element = (
    <input
      ref={input}
      type="file"
      accept={[...IMAGE_TYPES, '.dxf'].join(',')}
      hidden
      onChange={(e) => {
        void open(e.target.files?.[0]);
        e.target.value = '';
      }}
    />
  );
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault();
    },
    onDrop: (e: React.DragEvent) => {
      const file = e.dataTransfer.files[0];
      if (!file) return;
      e.preventDefault();
      void open(file);
    },
  };
  return { element, choose: () => input.current?.click(), loading, dropProps };
}

/** Pre-processing of a logo: choose per shape how it is cut, then create the job. */
export function ArtworkPanel() {
  const { artwork: signal, state, act, setTab } = useStore();
  const [data, setData] = useState<Artwork | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [depthDraft, setDepthDraft] = useState<string | null>(null);
  const [widthDraft, setWidthDraft] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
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
          <Button size="sm" variant="outline" onClick={() => setTab('assistant')}>
            Open chat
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
    setBusy(false);
  };

  const dxf = data.source === 'dxf';
  const order: Mode[] = vbit
    ? ['vcarve', 'outline', 'pocket', 'skip']
    : dxf
      ? ['part', 'part-open', 'cutout', 'outline', 'pocket', 'skip']
      : ['outline', 'pocket', 'skip'];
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

  const createJob = async () => {
    setBusy(true);
    const depthValue = depthDraft !== null ? Number(depthDraft) : depth;
    const r = await act(
      () =>
        api.action<{ validation: { ok: boolean } }>('create_engraving_job', {
          artworkId: data.artworkId,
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

  const pad = Math.max(groove, 2);
  const viewBox = `${-pad} ${-pad} ${data.widthMm + 2 * pad} ${data.heightMm + 2 * pad}`;
  const warnings = data.shapes.filter((s) => s.notes.length > 0);

  return (
    <div
      className="flex min-h-full flex-col gap-3 p-3 text-sm outline-none *:shrink-0"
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
      <div className="flex items-center gap-2">
        <h3 className="flex-1 truncate font-semibold" title={data.name}>
          {data.name}
        </h3>
        <span className="font-mono text-xs text-muted-foreground">
          {data.widthMm} × {data.heightMm} mm · {data.shapes.length} shapes
        </span>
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

      <div className="rounded border bg-[oklch(0.86_0.06_75)] p-1">
        <svg
          viewBox={viewBox}
          className="block max-h-56 w-full"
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
                onClick={() => cycle(s)}
                onHover={(h) => setHover(h ? s.index : null)}
              />
            ))}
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
          title={vbit ? undefined : 'Install a V-bit (Workpiece & tools) to V-carve'}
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
          onOpenWorkpiece={() => setTab('setup')}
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

      <div className="rounded border px-2 py-1.5 text-xs">
        <span className="text-muted-foreground">Tool: </span>
        {tool?.name ?? '—'}
        {vbit
          ? ` · ${fmt(data.tool.angleDeg ?? 0)}° · tip ${fmt(data.tool.tipDiameterMm ?? 0)} mm`
          : ` · Ø${fmt(data.tool.diameterMm)} mm`}
        <button
          type="button"
          className="ml-2 text-primary hover:underline"
          onClick={() => setTab('setup')}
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
              ? 'Cutting through needs a spoilboard (Workpiece & tools)'
              : undefined
          }
          onClick={() => void createJob()}
        >
          {data.jobId ? 'Update job' : 'Create job'}
        </Button>
      </div>
    </div>
  );
}

/** Material colours: groove / cleared material, V-carve (deepest), skipped shapes. */
const WOOD_CUT = 'oklch(0.48 0.08 60)';
const WOOD_DEEP = 'oklch(0.3 0.05 55)';
const SKIP = 'oklch(0.55 0.02 60)';
const HIGHLIGHT = 'oklch(0.62 0.17 250)';
/** Cut-out parts: the piece itself and the slot through the stock around it. */
const PART = 'oklch(0.93 0.05 85)';
const THROUGH_CUT = 'oklch(0.25 0.02 60)';

/** Fill patterns: pocket = hatched (cleared area), V-carve = dark with a V-groove pattern. */
function ModePatterns({ size }: { size: number }) {
  return (
    <defs>
      <pattern
        id="art-pocket"
        width={size}
        height={size}
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width={size} height={size} fill={WOOD_CUT} />
        <line
          x1={0}
          y1={0}
          x2={0}
          y2={size}
          stroke="oklch(0.62 0.07 65)"
          strokeWidth={size * 0.35}
        />
      </pattern>
      <pattern id="art-vcarve" width={size * 1.4} height={size} patternUnits="userSpaceOnUse">
        <rect width={size * 1.4} height={size} fill={WOOD_DEEP} />
        <path
          d={`M0,0 L${size * 0.7},${size} L${size * 1.4},0`}
          fill="none"
          stroke="oklch(0.45 0.06 58)"
          strokeWidth={size * 0.12}
        />
      </pattern>
    </defs>
  );
}

function Swatch({ mode }: { mode: Mode }) {
  return (
    <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden className="shrink-0 rounded-sm">
      <rect width="22" height="12" fill="oklch(0.86 0.06 75)" />
      {mode === 'outline' && (
        <rect x="3" y="2" width="16" height="8" fill="none" stroke={WOOD_CUT} strokeWidth="2.5" />
      )}
      {mode === 'pocket' && <rect x="3" y="2" width="16" height="8" fill="url(#art-pocket)" />}
      {mode === 'vcarve' && <rect x="3" y="2" width="16" height="8" fill="url(#art-vcarve)" />}
      {mode === 'skip' && (
        <rect x="3" y="2" width="16" height="8" fill="none" stroke={SKIP} strokeDasharray="2 1.5" />
      )}
      {(mode === 'part' || mode === 'part-open') && (
        <>
          <rect
            x="3"
            y="2"
            width="16"
            height="8"
            fill={PART}
            stroke={THROUGH_CUT}
            strokeWidth="1.5"
          />
          <circle
            cx="11"
            cy="6"
            r="2"
            fill={mode === 'part' ? 'url(#art-pocket)' : 'none'}
            stroke={THROUGH_CUT}
            strokeWidth="1"
          />
        </>
      )}
      {mode === 'cutout' && (
        <rect
          x="3"
          y="2"
          width="16"
          height="8"
          fill={THROUGH_CUT}
          stroke={THROUGH_CUT}
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

function ShapePath({
  shape,
  groove,
  highlighted,
  onClick,
  onHover,
}: {
  shape: Shape;
  groove: number;
  highlighted: boolean;
  onClick(): void;
  onHover(on: boolean): void;
}) {
  const d = shape.loops.map((loop) => `M${loop.map(([x, y]) => `${x},${y}`).join('L')}Z`).join('');
  // Transparent fill still catches clicks inside outline and skipped shapes.
  const fill =
    shape.mode === 'pocket'
      ? 'url(#art-pocket)'
      : shape.mode === 'vcarve'
        ? 'url(#art-vcarve)'
        : shape.mode === 'part' || shape.mode === 'part-open'
          ? PART
          : shape.mode === 'cutout'
            ? THROUGH_CUT
            : 'transparent';
  const part = shape.mode === 'part' || shape.mode === 'part-open';
  const holes = shape.loops.slice(1);
  return (
    <g
      className="cursor-pointer"
      onClick={onClick}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <title>{`${shape.label}: ${MODE_LABEL[shape.mode]} (click to change)`}</title>
      {shape.mode === 'outline' && (
        <path d={d} fill="none" stroke={WOOD_CUT} strokeWidth={groove} strokeLinejoin="round" />
      )}
      {(part || shape.mode === 'cutout') && (
        // The slot the tool cuts through the stock, along the edge.
        <path
          d={`M${shape.loops[0]!.map(([x, y]) => `${x},${y}`).join('L')}Z`}
          fill="none"
          stroke={THROUGH_CUT}
          strokeWidth={groove}
          strokeLinejoin="round"
        />
      )}
      {part &&
        holes.map((loop, i) => (
          <path
            key={i}
            d={`M${loop.map(([x, y]) => `${x},${y}`).join('L')}Z`}
            fill={shape.mode === 'part' ? 'url(#art-pocket)' : 'none'}
            stroke={THROUGH_CUT}
            strokeWidth={shape.mode === 'part' ? 0.35 : groove}
          />
        ))}
      <path
        d={d}
        fillRule="evenodd"
        fill={fill}
        opacity={shape.mode === 'skip' && !highlighted ? 0.6 : 1}
        stroke={highlighted ? HIGHLIGHT : shape.mode === 'skip' ? SKIP : 'none'}
        strokeWidth={highlighted ? 0.8 : 0.35}
        strokeDasharray={shape.mode === 'skip' ? '1.2 0.8' : undefined}
      />
    </g>
  );
}

/** update_artwork returns no geometry; keep the outlines already loaded. */
function mergeGeometry(next: Shape[], previous: Shape[]): Shape[] {
  return next.map((s) => ({ ...previous[s.index]!, ...s, loops: previous[s.index]?.loops ?? [] }));
}

const fmt = (v: number) => String(Math.round(v * 100) / 100);

const SOURCE_LABEL = {
  job: 'this job',
  material: 'material',
  tool: 'tool default',
  default: 'not set',
} as const;

/**
 * Depth per pass and feed for this job. Empty fields use the installed tool's values for the
 * workpiece material (Workpiece & tools).
 */
function CuttingOverrides({
  artwork,
  tool,
  material,
  busy,
  onChange,
}: {
  artwork: Artwork;
  tool: Parameters<typeof cuttingData>[0];
  material: string | null;
  busy: boolean;
  onChange(change: Record<string, unknown>): void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const base = cuttingData(tool, material);
  const from = base.material
    ? `${SOURCE_LABEL.material} ${base.material}`
    : SOURCE_LABEL[base.source.depthPerPassMm];
  const field = (key: 'depthPerPassMm' | 'feedRateMmPerMin', label: string, title: string) => {
    const own = artwork[key] ?? null;
    const fallback = base[key];
    const src =
      base.material && base.source[key] === 'material' ? from : SOURCE_LABEL[base.source[key]];
    return (
      <label className="space-y-0.5" title={title}>
        <span className="text-[11px] text-muted-foreground">
          {label} · {own !== null ? SOURCE_LABEL.job : src}
        </span>
        <Input
          className="font-mono"
          inputMode="decimal"
          disabled={busy}
          data-testid={`artwork-${key}`}
          placeholder={fallback !== null ? fmt(fallback) : '—'}
          value={draft[key] ?? (own !== null ? String(own) : '')}
          onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
          onBlur={() => {
            const raw = draft[key];
            if (raw === undefined) return;
            setDraft(({ [key]: _gone, ...rest }) => rest);
            const v = raw.trim() === '' ? null : Number(raw.replace(',', '.'));
            if (v !== null && !(v > 0)) return;
            if (v !== own) onChange({ [key]: v });
          }}
        />
      </label>
    );
  };
  return (
    <fieldset className="space-y-1.5 rounded border p-2" aria-label="Cutting data">
      <legend className="px-1 text-[11px] font-semibold text-muted-foreground">
        Cutting data for this job
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {field(
          'depthPerPassMm',
          'Depth per pass (mm)',
          'How far the tool goes down per pass. More depth means fewer passes and a shorter job. Empty = the tool setting.',
        )}
        {field(
          'feedRateMmPerMin',
          'Feed (mm/min)',
          'Cutting feed for this job. Empty = the tool setting.',
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Plunge {base.plungeRateMmPerMin ?? '—'} mm/min · stepover {base.stepoverPercent} %
        {base.spindleRpm ? ` · spindle about ${base.spindleRpm} rpm (set it by hand)` : ''}
        {material && !base.material ? ` · no row for ${material}, tool defaults apply` : ''}
      </p>
    </fieldset>
  );
}

/** Cutting through the stock: tabs and how far into the spoilboard. */
function CutThrough({
  tabs,
  overcutMm,
  spoilboard,
  thicknessMm,
  busy,
  onChange,
  onOpenWorkpiece,
}: {
  tabs: Tabs;
  overcutMm: number;
  spoilboard: { thicknessMm: number; cutThroughAllowanceMm: number } | null;
  thicknessMm: number | null;
  busy: boolean;
  onChange(change: Record<string, unknown>): void;
  onOpenWorkpiece(): void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const field = (
    key: string,
    label: string,
    value: number,
    apply: (v: number) => Record<string, unknown>,
    title: string,
    integer = false,
  ) => (
    <label className="space-y-0.5" title={title}>
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <Input
        className="font-mono"
        inputMode={integer ? 'numeric' : 'decimal'}
        disabled={busy}
        value={draft[key] ?? String(value)}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
        onBlur={() => {
          const raw = draft[key];
          if (raw === undefined) return;
          const v = Number(raw);
          setDraft(({ [key]: _gone, ...rest }) => rest);
          if (Number.isFinite(v) && v >= 0 && v !== value)
            onChange(apply(integer ? Math.round(v) : v));
        }}
      />
    </label>
  );
  const depth =
    thicknessMm !== null && spoilboard
      ? thicknessMm + Math.min(overcutMm, spoilboard.cutThroughAllowanceMm)
      : null;
  return (
    <fieldset className="space-y-1.5 rounded border p-2" aria-label="Cutting through">
      <legend className="px-1 text-[11px] font-semibold text-muted-foreground">
        Cutting through{depth !== null ? ` · depth ${fmt(depth)} mm` : ''}
      </legend>
      {!spoilboard ? (
        <p className="flex gap-1.5 text-xs text-warn">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Cutting parts out needs a spoilboard under the workpiece.{' '}
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={onOpenWorkpiece}
            >
              Set it in Workpiece & tools
            </button>
          </span>
        </p>
      ) : null}
      <div className="grid grid-cols-4 gap-2">
        {field(
          'count',
          'Tabs',
          tabs.count,
          (v) => ({ tabs: { count: v } }),
          'Tabs per part contour (0 = none: the part comes loose)',
          true,
        )}
        {field(
          'width',
          'Tab width',
          tabs.widthMm,
          (v) => ({ tabs: { widthMm: v } }),
          'Length of each material bridge along the contour (mm)',
        )}
        {field(
          'height',
          'Tab height',
          tabs.heightMm,
          (v) => ({ tabs: { heightMm: v } }),
          'Height of the bridges above the stock bottom (mm)',
        )}
        {field(
          'overcut',
          'Into board',
          overcutMm,
          (v) => ({ overcutMm: v }),
          `How far the cut goes into the spoilboard (mm; at most its allowance${spoilboard ? ` of ${fmt(spoilboard.cutThroughAllowanceMm)} mm` : ''})`,
        )}
      </div>
    </fieldset>
  );
}
