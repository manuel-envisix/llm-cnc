import { AlertTriangle } from 'lucide-react';
import { cuttingData } from '@envisix/shared';
import { useState } from 'react';
import { Input } from '@/envisix/components/ui/input';
import { stepoverPercent } from '@/envisix/lib/calc';
import { ALL_MODES, MODE_LABEL, type Artwork, type Shape, type Tabs } from '@/envisix/components/artwork/model';

/** update_artwork returns no geometry; keep the outlines already loaded. */
export function mergeGeometry(next: Shape[], previous: Shape[]): Shape[] {
  return next.map((s) => ({ ...previous[s.index]!, ...s, loops: previous[s.index]?.loops ?? [] }));
}

export const fmt = (v: number) => String(Math.round(v * 100) / 100);

export const SOURCE_LABEL = {
  job: 'this job',
  material: 'material',
  tool: 'tool default',
  default: 'not set',
} as const;

/**
 * Depth per pass, feeds and stepover for this job (Estlcam: Zustellung, Vorschub,
 * Eintauchvorschub, Räumzustellung). Empty fields use the installed tool's values for the
 * workpiece material (Tools).
 */
export function CuttingOverrides({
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
  const field = (
    key: 'depthPerPassMm' | 'feedRateMmPerMin' | 'plungeRateMmPerMin' | 'stepoverPercent',
    label: string,
    title: string,
    range: [number, number] = [0, Infinity],
  ) => {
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
            const v =
              raw.trim() === ''
                ? null
                : key === 'stepoverPercent'
                  ? stepoverPercent(raw, tool?.diameterMm)
                  : Number(raw.replace(',', '.'));
            if (v !== null && !(v > range[0] && v <= range[1])) return;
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
        {field(
          'plungeRateMmPerMin',
          'Plunge feed (mm/min)',
          'Feed while the tool goes down, also on ramps. Empty = the tool setting.',
        )}
        {field(
          'stepoverPercent',
          'Stepover (%)',
          'How far apart the rings are when clearing pockets and holes, in percent of the tool diameter, or in mm with "mm" (0,5mm). Estlcam "Räumzustellung"; on a V-bit it spaces the carve floor passes. More stepover means a shorter job and more load on the tool. Empty = the tool setting.',
          [0.999, 95],
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {base.spindleRpm ? `Spindle about ${base.spindleRpm} rpm (set it by hand). ` : ''}
        {material && !base.material ? `No row for ${material}, tool defaults apply.` : ''}
      </p>
    </fieldset>
  );
}

/** Cutting through the stock: tabs and how far into the spoilboard. */
export function CutThrough({
  tabs,
  overcutMm,
  finishMm = 0,
  spoilboard,
  thicknessMm,
  busy,
  onChange,
  onOpenWorkpiece,
}: {
  tabs: Tabs;
  overcutMm: number;
  finishMm?: number;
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
              Set it in Tools
            </button>
          </span>
        </p>
      ) : null}
      <div className="grid grid-cols-5 gap-2">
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
          'Height of the bridges above the bottom of the cut (mm), as in Estlcam',
        )}
        {field(
          'finish',
          'Finishing',
          finishMm,
          (v) => ({ finishMm: v }),
          'Finishing allowance (mm, Estlcam Schlichten): walls are roughed this far from the line, then cut to size in one pass at full depth. 0 = no finishing pass. Also applies to pockets.',
        )}
        {field(
          'overcut',
          'Into board',
          overcutMm,
          (v) => ({ overcutMm: v }),
          `How far the cut goes into the spoilboard (mm; at most its allowance${spoilboard ? ` of ${fmt(spoilboard.cutThroughAllowanceMm)} mm` : ''})`,
        )}
      </div>
      <label
        className="flex items-center gap-2 text-sm"
        title="The tool rises and falls along a curve over each tab instead of lifting straight up (Estlcam: rounded tabs). Easier on the tool; the bridge is thinner towards its ends."
      >
        <input
          type="checkbox"
          disabled={busy}
          checked={tabs.round ?? false}
          onChange={(e) => onChange({ tabs: { round: e.target.checked } })}
        />
        Rounded tabs
      </label>
    </fieldset>
  );
}


const DIRECTIONS = [
  ['as-drawn', 'As drawn'],
  ['climb', 'Climb'],
  ['conventional', 'Conventional'],
] as const;

/** Cut direction of contours and the ramp length for plunging (CAM-04, CAM-07). */
export function PathOptions({
  direction,
  rampMm,
  rampAngleDeg = 0,
  leadInMm,
  arcs,
  busy,
  onChange,
}: {
  direction: Artwork['direction'];
  rampMm: number;
  rampAngleDeg?: number;
  leadInMm: number;
  arcs: boolean;
  busy: boolean;
  onChange(change: Record<string, unknown>): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [leadDraft, setLeadDraft] = useState<string | null>(null);
  const [angleDraft, setAngleDraft] = useState<string | null>(null);
  return (
    <fieldset className="grid grid-cols-2 gap-2 rounded border p-2" aria-label="Path options">
      <legend className="px-1 text-[11px] font-semibold text-muted-foreground">Path</legend>
      <label
        className="space-y-0.5"
        title="Cut direction of part, cut-out and hole contours, for a clockwise spindle. Climb: outside contours run counter-clockwise, inside contours clockwise."
      >
        <span className="text-[11px] text-muted-foreground">Direction</span>
        <select
          className="h-8 w-full rounded-md border bg-background px-2 text-sm"
          disabled={busy}
          value={direction}
          onChange={(e) => onChange({ direction: e.target.value })}
        >
          {DIRECTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label
        className="space-y-0.5"
        title={
          rampAngleDeg > 0
            ? 'The ramp angle sets the ramp length. Set the angle to 0 to use a fixed length.'
            : 'Length along a closed contour over which the tool ramps down to the next depth. 0 plunges straight. Pockets and holes enter on a spiral round their centre; a ramp never runs over a tab.'
        }
      >
        <span className="text-[11px] text-muted-foreground">Ramp (mm)</span>
        <Input
          className="font-mono"
          inputMode="decimal"
          disabled={busy || rampAngleDeg > 0}
          value={draft ?? String(rampMm)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const v = Number(draft);
            const raw = draft;
            setDraft(null);
            if (raw !== null && Number.isFinite(v) && v >= 0 && v <= 100 && v !== rampMm)
              onChange({ rampMm: v });
          }}
        />
      </label>
      <label
        className="space-y-0.5"
        title="Plunge angle (Estlcam Eintauchwinkel): the tool ramps down along the contour, as long as the depth step needs at this angle, at most one lap. 0 = use the ramp length. Pockets and holes enter on a spiral round their centre; a ramp never runs over a tab."
      >
        <span className="text-[11px] text-muted-foreground">Ramp angle (°)</span>
        <Input
          className="font-mono"
          inputMode="decimal"
          aria-label="Ramp angle"
          disabled={busy}
          value={angleDraft ?? String(rampAngleDeg)}
          onChange={(e) => setAngleDraft(e.target.value)}
          onBlur={() => {
            const v = Number(angleDraft);
            const raw = angleDraft;
            setAngleDraft(null);
            if (raw !== null && Number.isFinite(v) && v >= 0 && v <= 90 && v !== rampAngleDeg)
              onChange({ rampAngleDeg: v });
          }}
        />
      </label>
      <label
        className="space-y-0.5"
        title="Straight approach on the waste side before a closed contour is cut, instead of plunging on the line. 0 plunges on the line. Check the toolpath preview: the approach does not look at neighbouring shapes."
      >
        <span className="text-[11px] text-muted-foreground">Lead-in (mm)</span>
        <Input
          className="font-mono"
          inputMode="decimal"
          disabled={busy}
          value={leadDraft ?? String(leadInMm)}
          onChange={(e) => setLeadDraft(e.target.value)}
          onBlur={() => {
            const v = Number(leadDraft);
            const raw = leadDraft;
            setLeadDraft(null);
            if (raw !== null && Number.isFinite(v) && v >= 0 && v <= 50 && v !== leadInMm)
              onChange({ leadInMm: v });
          }}
        />
      </label>
      <label
        className="col-span-2 flex items-center gap-2 text-sm"
        title="Circles are cut as one G2 or G3 arc per pass instead of many short lines."
      >
        <input
          type="checkbox"
          disabled={busy}
          checked={arcs}
          onChange={(e) => onChange({ arcs: e.target.checked })}
        />
        Circles as arcs (G2/G3)
      </label>
    </fieldset>
  );
}

/** One mode for every shape of a DXF layer (CAM-06). Only shown for drawings with layers. */
export function LayerModes({
  artwork,
  busy,
  onChange,
}: {
  artwork: Artwork;
  busy: boolean;
  onChange(change: Record<string, unknown>): void;
}) {
  if (artwork.layers.length === 0) return null;
  return (
    <fieldset className="space-y-1 rounded border p-2" aria-label="DXF layers">
      <legend className="px-1 text-[11px] font-semibold text-muted-foreground">Layers</legend>
      {artwork.layers.map((layer) => {
        const modes = new Set(
          artwork.shapes.filter((s) => s.layer === layer.name).map((s) => s.mode),
        );
        const current = modes.size === 1 ? [...modes][0]! : '';
        return (
          <label key={layer.name} className="flex items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate" title={layer.name}>
              {layer.name} <span className="font-mono text-muted-foreground">{layer.shapes}</span>
            </span>
            <select
              aria-label={`Mode of layer ${layer.name}`}
              className="h-8 rounded-md border bg-background px-2 text-xs"
              disabled={busy}
              value={current}
              onChange={(e) => onChange({ layerModes: { [layer.name]: e.target.value } })}
            >
              {current === '' && <option value="">Mixed</option>}
              {ALL_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {MODE_LABEL[mode]}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </fieldset>
  );
}

/** Cutting order of parts and cut-outs (CAM-02). A part's holes are always cut before its outside. */
export function CutOrder({
  artwork,
  busy,
  onChange,
}: {
  artwork: Artwork;
  busy: boolean;
  onChange(change: Record<string, unknown>): void;
}) {
  const order = artwork.partOrder;
  if (order.length < 2) return null;
  const move = (at: number, by: -1 | 1) => {
    const next = [...order];
    const other = at + by;
    [next[at], next[other]] = [next[other]!, next[at]!];
    onChange({ partOrder: next });
  };
  return (
    <fieldset className="rounded border p-2" aria-label="Cutting order">
      <legend className="px-1 text-[11px] font-semibold text-muted-foreground">Cutting order</legend>
      <ol className="max-h-32 space-y-0.5 overflow-auto text-xs">
        {order.map((index, at) => (
          <li key={index} className="flex items-center gap-1">
            <span className="w-5 text-right font-mono text-muted-foreground">{at + 1}</span>
            <span className="flex-1 truncate">
              {artwork.shapes.find((s) => s.index === index)?.label ?? `Shape ${index + 1}`}
            </span>
            <button
              type="button"
              className="rounded border px-1.5 disabled:opacity-30"
              disabled={busy || at === 0}
              aria-label={`Cut shape ${index + 1} earlier`}
              onClick={() => move(at, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="rounded border px-1.5 disabled:opacity-30"
              disabled={busy || at === order.length - 1}
              aria-label={`Cut shape ${index + 1} later`}
              onClick={() => move(at, 1)}
            >
              ↓
            </button>
          </li>
        ))}
      </ol>
    </fieldset>
  );
}

const NO_PLACEMENT = { dxMm: 0, dyMm: 0, rotateDeg: 0 };

/** Move, turn and copy shapes by hand (CAM-09). Values are relative to the shape's original place. */
export function PlaceShapes({
  artwork,
  busy,
  onChange,
}: {
  artwork: Artwork;
  busy: boolean;
  onChange(change: Record<string, unknown>): void;
}) {
  const [chosen, setChosen] = useState(0);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const index = artwork.shapes.some((s) => s.index === chosen) ? chosen : 0;
  const placement = artwork.layout[String(index)] ?? NO_PLACEMENT;
  const originals = artwork.shapes.length - artwork.copies.length;
  const field = (key: keyof typeof NO_PLACEMENT, label: string, unit: string) => (
    <label className="space-y-0.5">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <Input
        className="font-mono"
        inputMode="decimal"
        disabled={busy}
        aria-label={`${label} (${unit})`}
        value={draft[key] ?? String(placement[key])}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
        onBlur={() => {
          const raw = draft[key];
          setDraft((d) => {
            const { [key]: _gone, ...rest } = d;
            return rest;
          });
          const v = Number(raw);
          if (raw !== undefined && Number.isFinite(v) && v !== placement[key]) {
            onChange({ layout: { [String(index)]: { ...placement, [key]: v } } });
          }
        }}
      />
    </label>
  );
  const copy = () => {
    const shape = artwork.shapes.find((s) => s.index === index);
    if (!shape) return;
    const source = index >= originals ? (artwork.copies[index - originals] ?? index) : index;
    const width = shape.bounds[2] - shape.bounds[0];
    const next = artwork.shapes.length;
    onChange({
      copies: [...artwork.copies, source],
      layout: { [String(next)]: { dxMm: Math.round((width + 5) * 10) / 10, dyMm: 0, rotateDeg: 0 } },
    });
    setChosen(next);
  };
  return (
    <fieldset className="grid grid-cols-3 gap-2 rounded border p-2" aria-label="Place shapes">
      <legend className="px-1 text-[11px] font-semibold text-muted-foreground">Place</legend>
      <label className="col-span-3 space-y-0.5">
        <span className="text-[11px] text-muted-foreground">Shape</span>
        <select
          className="h-8 w-full rounded-md border bg-background px-2 text-sm"
          disabled={busy}
          value={index}
          onChange={(e) => setChosen(Number(e.target.value))}
        >
          {artwork.shapes.map((s) => (
            <option key={s.index} value={s.index}>
              {s.index >= originals ? `${s.label} (copy)` : s.label}
            </option>
          ))}
        </select>
      </label>
      {field('dxMm', 'Move X', 'mm')}
      {field('dyMm', 'Move Y', 'mm')}
      {field('rotateDeg', 'Rotate', 'deg')}
      <div className="col-span-3 flex gap-2">
        <button
          type="button"
          className="rounded border px-2 py-1 text-xs disabled:opacity-40"
          disabled={busy}
          onClick={copy}
        >
          Copy shape
        </button>
        <button
          type="button"
          className="rounded border px-2 py-1 text-xs disabled:opacity-40"
          disabled={busy || artwork.copies.length === 0}
          onClick={() => onChange({ copies: artwork.copies.slice(0, -1) })}
        >
          Remove last copy
        </button>
        <button
          type="button"
          className="rounded border px-2 py-1 text-xs disabled:opacity-40"
          disabled={busy || placement === NO_PLACEMENT}
          onClick={() => onChange({ layout: { [String(index)]: NO_PLACEMENT } })}
        >
          Reset place
        </button>
      </div>
    </fieldset>
  );
}
