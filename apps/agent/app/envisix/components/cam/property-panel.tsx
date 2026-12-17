import { AlertTriangle } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '@/envisix/lib/api';
import type { Tool } from '@/envisix/lib/types';
import { cn } from '@/envisix/lib/utils';
import {
  ALL_MODES,
  MODE_HINT,
  MODE_LABEL,
  THROUGH,
  type Artwork,
  type Mode,
  type PocketStrategy,
  type Shape,
  type ThreadKind,
} from '@/envisix/components/artwork/model';
import { fmt } from '@/envisix/components/artwork/cutting-controls';
import { NumberField } from '@/envisix/components/cam/number-field';
import {
  FIELDS,
  appliesToAll,
  common,
  fieldTooltip,
  type PropertyField,
} from '@/envisix/components/cam/properties';
import { PATH_EDITS, type PaletteId, type PaletteTool } from '@/envisix/components/cam/operations';
import { Tile } from '@/envisix/components/cam/palette';
import { depthForWidth, grooveWidth } from '@/envisix/components/cam/side-band';

const r2 = (v: number) => Math.round(v * 100) / 100;
import { STATE_COLOUR, depthColour, objectState } from '@/envisix/components/cam/canvas';

/** Operations the installed tool and the drawing allow. */
export function allowedModes(data: Artwork, vbit: boolean, current?: Mode): Mode[] {
  const dxf = data.source === 'dxf';
  return ALL_MODES.filter(
    (m) =>
      m === current ||
      ((dxf || !THROUGH.includes(m)) && (m !== 'vcarve' || vbit) && !(THROUGH.includes(m) && vbit)),
  );
}

/** Field backgrounds as in Estlcam: green = set, yellow = asked, salmon = tabs, blue = finishing. */
const TONE = {
  depth: 'bg-[oklch(0.93_0.09_140)]',
  ask: 'bg-[oklch(0.95_0.11_100)]',
  tab: 'bg-[oklch(0.88_0.07_40)]',
  finish: 'bg-[oklch(0.95_0.1_100)]',
  plain: 'bg-white',
} as const;

export interface SettingsChange {
  name?: string | null;
  depthMm?: number | null;
  finishMm?: number | null;
  startDepthMm?: number | null;
  order?: number | null;
  holes?: boolean | null;
  toolId?: string | null;
  pocketing?: PocketStrategy | null;
  thread?: ThreadKind | null;
  chamferMm?: number | null;
  chamferToolId?: string | null;
  finishToolId?: string | null;
  pocketToolId?: string | null;
  tabs?: Record<string, number | boolean> | null;
}

/**
 * Bottom-right panel for the selected objects (Estlcam's property area): name and operation,
 * the fields of the registry in two columns, and the path edits below. Shown only while
 * something is selected.
 */
export function SelectionPanel({
  data,
  selected,
  vbit,
  busy,
  activeId,
  disabled,
  onModes,
  onSettings,
  onEvenTabs,
  onPick,
}: {
  data: Artwork;
  selected: readonly Shape[];
  vbit: boolean;
  busy: boolean;
  activeId: PaletteId;
  disabled: Partial<Record<PaletteId, string>>;
  onModes(mode: Mode): void;
  onSettings(change: SettingsChange): void;
  /** Back to evenly spaced tabs for the selected parts. */
  onEvenTabs(): void;
  onPick(tool: PaletteTool): void;
}) {
  const [tools, setTools] = useState<Tool[]>([]);
  useEffect(() => {
    let live = true;
    void api
      .action<Tool[]>('list_tools', {})
      .then((t) => live && setTools(t))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const mode = common(selected, (s) => s.mode);
  const name = selected.length === 1 ? selected[0]!.label : `${selected.length} objects`;
  const notes = selected.flatMap((s) => s.notes.map((n) => `${s.label}: ${n}`));
  const modes = allowedModes(data, vbit, mode === 'mixed' ? undefined : mode);
  const placed = selected.some((s) => (data.tabPoints[s.index]?.length ?? 0) > 0);
  const held = (s: Shape) =>
    THROUGH.includes(s.mode) && ((s.tabs?.count ?? 0) > 0 || (data.tabPoints[s.index]?.length ?? 0) > 0);
  const tabbed = selected.length > 0 && selected.every(held);
  const inverted = tabbed && selected.every((s) => s.ownTabs?.inverted === true);

  return (
    <section
      aria-label="Properties"
      data-testid="cam-properties"
      className="pointer-events-auto w-[30rem] space-y-1.5 rounded-lg border border-line-strong bg-[oklch(0.92_0.003_250)] p-2 text-xs shadow-sm"
    >
      <div className="grid grid-cols-2 gap-x-3">
        {selected.length === 1 ? (
          // Estlcam: the name box renames the object; empty goes back to the automatic label.
          <input
            key={`${selected[0]!.index}-${name}`}
            aria-label="Name of the selected object"
            className="h-7 min-w-0 truncate rounded border bg-[oklch(0.93_0.03_250)] px-2 font-medium"
            defaultValue={name}
            maxLength={40}
            title={name}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              e.stopPropagation();
            }}
            onBlur={(e) => {
              const next = e.currentTarget.value.trim();
              if (next !== name) onSettings({ name: next || null });
            }}
          />
        ) : (
          <div
            className="truncate rounded border bg-[oklch(0.93_0.03_250)] px-2 py-1 font-medium"
            title={name}
          >
            {name}
          </div>
        )}
        <div className="flex gap-1">
          <select
            id="cam-field-operation"
            aria-label="Operation of the selected objects"
            className="h-7 min-w-0 flex-1 rounded border bg-white px-1 text-xs"
            disabled={busy}
            value={mode === 'mixed' || mode === undefined ? '' : mode}
            onChange={(e) => e.target.value && onModes(e.target.value as Mode)}
          >
            {mode === 'mixed' && <option value="">mixed</option>}
            {modes.map((m) => (
              <option key={m} value={m} title={MODE_HINT[m]}>
                {m === 'skip' ? 'No operation' : MODE_LABEL[m]}
              </option>
            ))}
          </select>
          <OrderField
            label="Machining order of the selected objects"
            values={selected.map((s) => s.order ?? null)}
            busy={busy}
            onCommit={(order) => onSettings({ order })}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        {FIELDS.map((f) => (
          <FieldRow
            key={f.id}
            field={f}
            data={data}
            selected={selected}
            tools={tools}
            onSettings={onSettings}
          />
        ))}
      </div>

      {selected.some((s) => s.holes > 0) && (
        <label
          className="flex items-center gap-1.5"
          title="Off: only the outer outline is cut, the holes are left alone (Estlcam cuts each contour on its own). Use it when a hole holds other objects, e.g. the outline of a box whose inside is machined separately. Click into a hole with an operation to cut that hole as an object of its own."
        >
          <input
            type="checkbox"
            aria-label="Cut the holes of the selected objects"
            checked={selected.every((s) => s.cutsHoles !== false)}
            onChange={(e) => onSettings({ holes: e.target.checked ? null : false })}
          />
          Cut holes too (Löcher mitfräsen)
        </label>
      )}

      {notes.length > 0 && (
        <ul className="max-h-16 space-y-0.5 overflow-auto rounded border border-warn/40 bg-warn-surface p-1.5 text-warn-ink">
          {notes.map((n) => (
            <li key={n} className="flex gap-1">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              {n}
            </li>
          ))}
        </ul>
      )}

      <div
        className="flex items-end gap-1 border-t border-line-strong pt-1.5"
        aria-label="Path edits"
      >
        {PATH_EDITS.map((t) => (
          <Tile
            key={t.id}
            tool={t}
            size="sm"
            on={t.id === activeId || (t.kind === 'apply' && mode === t.mode)}
            reason={disabled[t.id]}
            onPick={onPick}
          />
        ))}
        {tabbed && (
          <button
            type="button"
            aria-pressed={inverted}
            className={cn(
              'ml-auto self-center rounded px-1 text-[11px] hover:underline',
              inverted ? 'bg-teal/15 font-medium text-teal-ink' : 'text-teal-ink',
            )}
            title="Invert tabs (Estlcam Haltestege invertieren): the tool cuts only where the tabs were and leaves tabs where it cut. To finish a part whose clamps sat on generous tabs. Click again to go back."
            onClick={() => onSettings({ tabs: { inverted: !inverted } })}
          >
            Invert tabs
          </button>
        )}
        {placed && (
          <button
            type="button"
            className="self-center text-[11px] text-teal-ink hover:underline"
            title="Remove the placed tabs: the parts get evenly spaced tabs again"
            onClick={onEvenTabs}
          >
            Even tabs
          </button>
        )}
      </div>
    </section>
  );
}

function FieldRow({
  field,
  data,
  selected,
  tools,
  onSettings,
}: {
  field: PropertyField;
  data: Artwork;
  selected: readonly Shape[];
  tools: readonly Tool[];
  onSettings(change: SettingsChange): void;
}) {
  const id = `cam-field-${field.id}`;
  const row = (control: ReactNode) => (
    <label
      htmlFor={id}
      className={cn(
        'grid grid-cols-[5.5rem_1fr] items-center gap-1',
        field.status === 'planned' && 'opacity-50',
      )}
      title={fieldTooltip(field)}
    >
      <span className="truncate text-right">{field.label}:</span>
      {control}
    </label>
  );
  const na = (text = 'N/A') =>
    row(
      <span id={id} className={cn('rounded border px-2 py-1 text-right font-mono', TONE[field.tone])}>
        {text}
      </span>,
    );
  if (field.status === 'planned') return na('—');

  if (field.id === 'depth') {
    // Through cuts take the stock thickness plus overcut; shown, not edited here.
    if (selected.every((s) => THROUGH.includes(s.mode))) {
      const d = common(selected, (s) => s.depthMm ?? null);
      return na(d === null ? 'spoilboard?' : d === 'mixed' ? 'through' : `through ${fmt(d!)}`);
    }
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.ownDepthMm ?? null);
    const missing = selected.some((s) => objectState(s) === 'missing');
    return row(
      <NumberField
        id={id}
        aria-label="Depth of the selected objects"
        value={own === 'mixed' || own === undefined ? null : own}
        placeholder={
          own === 'mixed'
            ? 'mixed'
            : missing
              ? 'Ask'
              : data.depthMm
                ? `job ${fmt(data.depthMm)}`
                : 'job'
        }
        className={cn('text-right', missing ? TONE.ask : TONE.depth)}
        onCommit={(v) => onSettings({ depthMm: v })}
      />,
    );
  }

  if (field.id === 'carveWidth') {
    if (!appliesToAll(field, selected)) return na();
    // The width the depth gives with each object's V-bit: one limit, shown two ways.
    const toolOf = (s: Shape) => tools.find((t) => t.id === s.toolId) ?? data.tool;
    const width = common(selected, (s) => {
      const depth = s.ownDepthMm ?? data.depthMm ?? null;
      return depth === null ? null : r2(grooveWidth(toolOf(s), depth));
    });
    return row(
      <NumberField
        id={id}
        aria-label="Carve width of the selected objects"
        value={width === 'mixed' || width === undefined ? null : width}
        placeholder={width === 'mixed' ? 'mixed' : 'Ask'}
        className={cn('text-right', TONE[field.tone])}
        min={0}
        onCommit={(v) => {
          if (v === null) return onSettings({ depthMm: null });
          const depth = depthForWidth(toolOf(selected[0]!), v);
          if (depth !== null && depth > 0) onSettings({ depthMm: r2(depth) });
        }}
      />,
    );
  }

  if (field.id === 'allowance') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => data.shapeSettings?.[String(s.index)]?.finishMm ?? null);
    return row(
      <NumberField
        id={id}
        aria-label="Finishing allowance of the selected objects"
        value={own === 'mixed' || own === undefined ? null : own}
        placeholder={own === 'mixed' ? 'mixed' : `job ${fmt(data.finishMm ?? 0)}`}
        className={cn('text-right', TONE[field.tone])}
        min={-3}
        onCommit={(v) => onSettings({ finishMm: v })}
      />,
    );
  }

  if (field.id === 'tool') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.ownToolId ?? null);
    return row(
      <select
        id={id}
        aria-label="Tool of the selected objects"
        className={cn('h-7 rounded border px-1 text-xs', TONE[field.tone])}
        value={own === 'mixed' || own === undefined || own === null ? '' : own}
        onChange={(e) => onSettings({ toolId: e.target.value || null })}
      >
        <option value="">{own === 'mixed' ? 'mixed' : 'Drawing tool'}</option>
        {tools.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>,
    );
  }

  if (field.id === 'chamfer') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.chamferMm ?? 0);
    return row(
      <NumberField
        id={id}
        aria-label="Chamfer of the selected objects"
        value={own === 'mixed' || own === undefined || own === 0 ? null : own}
        placeholder={own === 'mixed' ? 'mixed' : '0'}
        className={cn('text-right', TONE[field.tone])}
        min={0}
        onCommit={(v) => onSettings({ chamferMm: v })}
      />,
    );
  }

  if (field.id === 'pocketTool') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.pocketToolId ?? null);
    return row(
      <select
        id={id}
        aria-label="Pocketing tool of the selected objects"
        className={cn('h-7 rounded border px-1 text-xs', TONE[field.tone])}
        value={own === 'mixed' || own === undefined || own === null ? '' : own}
        onChange={(e) => onSettings({ pocketToolId: e.target.value || null })}
      >
        <option value="">{own === 'mixed' ? 'mixed' : 'Object tool'}</option>
        {tools.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>,
    );
  }

  if (field.id === 'finishTool') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.finishToolId ?? null);
    return row(
      <select
        id={id}
        aria-label="Finishing tool of the selected objects"
        className={cn('h-7 rounded border px-1 text-xs', TONE[field.tone])}
        value={own === 'mixed' || own === undefined || own === null ? '' : own}
        onChange={(e) => onSettings({ finishToolId: e.target.value || null })}
      >
        <option value="">{own === 'mixed' ? 'mixed' : 'Object tool'}</option>
        {tools.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>,
    );
  }

  if (field.id === 'chamferTool') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.chamferToolId ?? null);
    return row(
      <select
        id={id}
        aria-label="Chamfer tool of the selected objects"
        className={cn('h-7 rounded border px-1 text-xs', TONE[field.tone])}
        value={own === 'mixed' || own === undefined || own === null ? '' : own}
        onChange={(e) => onSettings({ chamferToolId: e.target.value || null })}
      >
        <option value="">{own === 'mixed' ? 'mixed' : 'None'}</option>
        {tools.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>,
    );
  }

  if (field.id === 'clearing') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.pocketing ?? 'parallel');
    return row(
      <select
        id={id}
        aria-label="Pocketing of the selected objects"
        className={cn('h-7 rounded border px-1 text-xs', TONE[field.tone])}
        value={own === 'mixed' || own === undefined ? '' : own}
        onChange={(e) =>
          e.target.value && onSettings({ pocketing: e.target.value as PocketStrategy })
        }
      >
        {own === 'mixed' && <option value="">mixed</option>}
        <option value="linear">Linear</option>
        <option value="linear-0">Linear 0°</option>
        <option value="linear-90">Linear 90°</option>
        <option value="linear-45">Linear 45°</option>
        <option value="linear-m45">Linear −45°</option>
        <option value="parallel">Parallel</option>
        <option value="peel">Peel</option>
        <option value="peel-inside">Peel from inside</option>
        <option value="peel-outside">Peel from outside</option>
        <option value="halfpipe">Halfpipe</option>
      </select>,
    );
  }

  if (field.id === 'thread') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.thread ?? 'inside-right');
    const labels: Record<ThreadKind, string> = {
      'inside-right': 'Inside, right',
      'inside-left': 'Inside, left',
      'outside-right': 'Outside, right',
      'outside-left': 'Outside, left',
    };
    return row(
      <select
        id={id}
        aria-label="Thread of the selected objects"
        className={cn('h-7 rounded border px-1 text-xs', TONE[field.tone])}
        value={own === 'mixed' || own === undefined ? '' : own}
        onChange={(e) => e.target.value && onSettings({ thread: e.target.value as ThreadKind })}
      >
        {own === 'mixed' && <option value="">mixed</option>}
        {(Object.keys(labels) as ThreadKind[]).map((k) => (
          <option key={k} value={k}>
            {labels[k]}
          </option>
        ))}
      </select>,
    );
  }

  if (field.id === 'startDepth') {
    if (!appliesToAll(field, selected)) return na();
    const own = common(selected, (s) => s.startDepthMm ?? 0);
    return row(
      <NumberField
        id={id}
        aria-label="Start depth of the selected objects"
        value={own === 'mixed' || own === undefined || own === 0 ? null : own}
        placeholder={own === 'mixed' ? 'mixed' : '0'}
        className={cn('text-right', TONE[field.tone])}
        onCommit={(v) => onSettings({ startDepthMm: v })}
      />,
    );
  }

  if (!appliesToAll(field, selected)) return na();
  const key = field.id === 'tabCount' ? 'count' : field.id === 'tabWidth' ? 'widthMm' : 'heightMm';
  const shown = common(selected, (s) => s.tabs?.[key] ?? data.tabs[key]);
  const own = selected.some((s) => s.ownTabs?.[key] !== undefined);
  return row(
    <span className="flex items-center gap-1">
      <NumberField
        id={id}
        aria-label={`${field.label} of the selected objects`}
        integer={key === 'count'}
        value={shown === 'mixed' || shown === undefined ? null : shown}
        placeholder={shown === 'mixed' ? 'mixed' : undefined}
        className={cn('text-right', TONE.tab)}
        onCommit={(v) => {
          if (v === null) return;
          onSettings({ tabs: { [key]: v } });
        }}
      />
      {own && (
        <button
          type="button"
          className="shrink-0 text-[10px] text-teal-ink hover:underline"
          title="Use the job's tab settings for these objects again"
          onClick={() => onSettings({ tabs: null })}
        >
          job
        </button>
      )}
    </span>,
  );
}

/** What the contour colours mean. */
export function Legend() {
  const rows: [string, string, boolean?][] = [
    [STATE_COLOUR.none, 'No operation', false],
    [STATE_COLOUR.missing, 'Depth missing'],
    ['url(#cam-legend-depth)', 'Depth: green shallow, blue deep'],
    [STATE_COLOUR.selected, 'Selected'],
  ];
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]" aria-label="Colours">
      {rows.map(([c, text, dashed]) => (
        <li key={text} className="flex items-center gap-1">
          <svg width="18" height="8" aria-hidden>
            <defs>
              <linearGradient id="cam-legend-depth" gradientUnits="userSpaceOnUse" x1="1" x2="17">
                <stop offset="0" stopColor={depthColour(0, 0, 1)} />
                <stop offset="1" stopColor={depthColour(1, 0, 1)} />
              </linearGradient>
            </defs>
            <line
              x1="1"
              x2="17"
              y1="4"
              y2="4"
              stroke={c}
              strokeWidth="2.5"
              strokeDasharray={dashed ? '4 3' : undefined}
            />
          </svg>
          {text}
        </li>
      ))}
    </ul>
  );
}

/** Estlcam's hint on the machining order field, in our words. */
export const ORDER_HINT =
  'Machining order (Estlcam Nr.). Empty = Auto: the CAM chooses. Positive numbers are cut first, from the smallest up, then the Auto objects, then the negative ones from the most negative up. Count 10, 20, 30 to leave room; equal numbers leave the order between them to the CAM. Applies within the job of one tool.';

/** The No. field: empty is Auto. */
export function OrderField({
  label,
  values,
  busy,
  onCommit,
}: {
  label: string;
  values: readonly (number | null)[];
  busy: boolean;
  onCommit(order: number | null): void;
}) {
  const shared = new Set(values);
  const value = shared.size === 1 ? [...shared][0]! : null;
  return (
    <span className="flex items-center gap-1" title={ORDER_HINT}>
      <span className="text-muted-foreground">No.</span>
      <NumberField
        aria-label={label}
        integer
        min={-9999}
        disabled={busy}
        value={value}
        placeholder={shared.size > 1 ? 'mixed' : 'Auto'}
        className="w-14 bg-[oklch(0.9_0.04_260)] text-right"
        onCommit={(v) => onCommit(v === null || v === 0 ? null : Math.trunc(v))}
      />
    </span>
  );
}
