import { AlertTriangle } from 'lucide-react';
import { Label } from '@/envisix/components/ui/input';
import { cn } from '@/envisix/lib/utils';
import {
  ALL_MODES,
  MODE_HINT,
  MODE_LABEL,
  THROUGH,
  type Artwork,
  type Mode,
  type Shape,
} from '@/envisix/components/artwork/model';
import { fmt } from '@/envisix/components/artwork/cutting-controls';
import { NumberField } from '@/envisix/components/cam/number-field';
import { FIELDS, appliesToAll, common, fieldTooltip, type PropertyField } from '@/envisix/components/cam/properties';
import { STATE_COLOUR, objectState } from '@/envisix/components/cam/canvas';

/** Operations the installed tool and the drawing allow. */
export function allowedModes(data: Artwork, vbit: boolean, current?: Mode): Mode[] {
  const dxf = data.source === 'dxf';
  return ALL_MODES.filter(
    (m) =>
      m === current ||
      ((dxf || !THROUGH.includes(m)) && (m !== 'vcarve' || vbit) && !(THROUGH.includes(m) && vbit)),
  );
}

/**
 * Properties of the selected objects (Estlcam's property panel). Fields come from the
 * registry in properties.ts; a field that does not apply to the selection shows N/A.
 */
export function PropertyPanel({
  data,
  selected,
  vbit,
  busy,
  onModes,
  onSettings,
}: {
  data: Artwork;
  selected: readonly Shape[];
  vbit: boolean;
  busy: boolean;
  onModes(mode: Mode): void;
  /** Per-object settings for every selected object (null clears a value). */
  onSettings(change: { depthMm?: number | null; tabs?: Record<string, number> | null }): void;
}) {
  if (selected.length === 0) {
    return (
      <section aria-label="Properties" className="space-y-2 p-3 text-xs text-muted-foreground">
        <h3 className="text-sm font-semibold text-ink">Properties</h3>
        <p>
          Pick an operation on the left (Part, Cutout, Engrave …) and click contours to make them
          objects. With Select (W) click objects to edit their depth and tabs here; Shift adds to
          the selection, Ctrl+A selects every object.
        </p>
        <Legend />
      </section>
    );
  }

  const mode = common(selected, (s) => s.mode);
  const name = selected.length === 1 ? selected[0]!.label : `${selected.length} objects`;
  const notes = selected.flatMap((s) => s.notes.map((n) => `${s.label}: ${n}`));
  const modes = allowedModes(data, vbit, mode === 'mixed' ? undefined : mode);

  return (
    <section aria-label="Properties" className="space-y-3 p-3 text-xs" data-testid="cam-properties">
      <h3 className="truncate text-sm font-semibold" title={name}>
        {name}
      </h3>
      <div className="space-y-0.5">
        <Label htmlFor="cam-field-operation" title="Operation of the selected objects">
          Operation
        </Label>
        <select
          id="cam-field-operation"
          className="h-7 w-full rounded-md border bg-background px-1 text-xs"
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
      </div>

      <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
        {FIELDS.map((f) => (
          <FieldRow key={f.id} field={f} data={data} selected={selected} busy={busy} onSettings={onSettings} />
        ))}
      </div>

      {notes.length > 0 && (
        <ul className="space-y-1 rounded border border-warn/40 bg-warn-surface p-2 text-warn-ink">
          {notes.map((n) => (
            <li key={n} className="flex gap-1">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              {n}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FieldRow({
  field,
  data,
  selected,
  busy,
  onSettings,
}: {
  field: PropertyField;
  data: Artwork;
  selected: readonly Shape[];
  busy: boolean;
  onSettings(change: { depthMm?: number | null; tabs?: Record<string, number> | null }): void;
}) {
  const id = `cam-field-${field.id}`;
  const label = (
    <Label htmlFor={id} title={fieldTooltip(field)} className={cn(field.status === 'planned' && 'opacity-50')}>
      {field.label}
      {field.unit ? ` (${field.unit})` : ''}
    </Label>
  );
  const na = (text = 'N/A') => (
    <span className="font-mono text-muted-foreground" title={fieldTooltip(field)}>
      {text}
    </span>
  );
  if (field.status === 'planned') return (
    <>
      {label}
      {na('planned')}
    </>
  );

  if (field.id === 'depth') {
    // Through cuts take the stock thickness plus overcut; shown, not editable here.
    if (selected.every((s) => THROUGH.includes(s.mode))) {
      const d = common(selected, (s) => s.depthMm ?? null);
      return (
        <>
          {label}
          {na(d === null ? 'needs a spoilboard' : d === 'mixed' ? 'through' : `through, ${fmt(d!)}`)}
        </>
      );
    }
    if (!appliesToAll(field, selected)) return (
      <>
        {label}
        {na()}
      </>
    );
    const own = common(selected, (s) => s.ownDepthMm ?? null);
    const missing = selected.some((s) => objectState(s) === 'missing');
    return (
      <>
        {label}
        <NumberField
          id={id}
          title={fieldTooltip(field)}
          aria-label="Depth of the selected objects"
          value={own === 'mixed' || own === undefined ? null : own}
          placeholder={
            own === 'mixed' ? 'mixed' : missing ? 'Ask: choose' : data.depthMm ? `job ${fmt(data.depthMm)}` : 'job'
          }
          className={cn(missing && 'border-[oklch(0.76_0.16_85)] bg-[oklch(0.97_0.05_90)]')}
          onCommit={(v) => onSettings({ depthMm: v })}
        />
      </>
    );
  }

  // Tab fields: only for through cuts.
  if (!appliesToAll(field, selected)) return (
    <>
      {label}
      {na()}
    </>
  );
  const key = field.id === 'tabCount' ? 'count' : field.id === 'tabWidth' ? 'widthMm' : 'heightMm';
  const shown = common(selected, (s) => s.tabs?.[key] ?? data.tabs[key]);
  const own = selected.some((s) => s.ownTabs?.[key] !== undefined);
  return (
    <>
      {label}
      <span className="flex items-center gap-1">
        <NumberField
          id={id}
          title={fieldTooltip(field)}
          aria-label={`${field.label} of the selected objects`}
          integer={key === 'count'}
          value={shown === 'mixed' || shown === undefined ? null : shown}
          placeholder={shown === 'mixed' ? 'mixed' : undefined}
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
      </span>
    </>
  );
}

/** What the contour colours mean. */
export function Legend() {
  const rows: [string, string, boolean?][] = [
    [STATE_COLOUR.none, 'Contour without operation', true],
    [STATE_COLOUR.missing, 'Object, depth missing'],
    [STATE_COLOUR.engrave, 'Engrave, pocket, carve, drill'],
    [STATE_COLOUR.through, 'Cut through (part, cutout)'],
    [STATE_COLOUR.selected, 'Selected'],
  ];
  return (
    <ul className="space-y-1" aria-label="Colours">
      {rows.map(([c, text, dashed]) => (
        <li key={text} className="flex items-center gap-2">
          <svg width="22" height="8" aria-hidden>
            <line x1="1" x2="21" y1="4" y2="4" stroke={c} strokeWidth="2.5" strokeDasharray={dashed ? '4 3' : undefined} />
          </svg>
          {text}
        </li>
      ))}
    </ul>
  );
}
