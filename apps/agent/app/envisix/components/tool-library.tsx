import { DEFAULT_MATERIALS, normalizeMaterial, presetMaterials } from '@envisix/shared';
import { useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { Badge, Input, Label, Select } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { stepoverPercent } from '@/envisix/lib/calc';
import type { Material, MaterialSetting, Tool } from '@/envisix/lib/types';
import { useStore } from '@/envisix/state/store';

/** Material names offered as suggestions: the library first, then names only tools use. */
export function materialSuggestions(tools: Tool[], library: readonly Material[] = []): string[] {
  const names = new Map<string, string>();
  for (const m of library) names.set(normalizeMaterial(m.name), m.name);
  for (const t of tools)
    for (const m of t.materials ?? []) names.set(normalizeMaterial(m.material), m.material);
  return [...names.values()];
}

/** Text of a number field; empty = no value. */
const text = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const num = (s: string): number | null => {
  const v = Number(s.replace(',', '.'));
  return s.trim() === '' || !Number.isFinite(v) ? null : v;
};

type NumKey =
  | 'diameterMm'
  | 'flutes'
  | 'feedRateMmPerMin'
  | 'plungeRateMmPerMin'
  | 'depthPerPassMm'
  | 'stepoverPercent'
  | 'spindleRpm'
  | 'angleDeg'
  | 'tipDiameterMm'
  | 'pitchMm'
  | 'threadDiameterMm';
type RowKey = Exclude<keyof MaterialSetting, 'material' | 'notes'>;

/** Strings while editing, so "0." and empty fields survive typing. */
type Draft = Omit<Tool, NumKey | 'materials'> &
  Record<NumKey, string> & {
    materials: (Record<RowKey, string> & { material: string; notes: string })[];
  };

const ROW_KEYS: [RowKey, string, string][] = [
  ['feedRateMmPerMin', 'Feed', 'mm/min'],
  ['plungeRateMmPerMin', 'Plunge', 'mm/min'],
  ['depthPerPassMm', 'Depth/pass', 'mm'],
  ['stepoverPercent', 'Stepover', '%'],
  ['spindleRpm', 'Spindle', 'rpm'],
];

function toDraft(t: Tool): Draft {
  return {
    ...t,
    diameterMm: text(t.diameterMm),
    flutes: text(t.flutes),
    feedRateMmPerMin: text(t.feedRateMmPerMin),
    plungeRateMmPerMin: text(t.plungeRateMmPerMin),
    depthPerPassMm: text(t.depthPerPassMm),
    stepoverPercent: text(t.stepoverPercent),
    spindleRpm: text(t.spindleRpm),
    angleDeg: text(t.angleDeg),
    tipDiameterMm: text(t.tipDiameterMm),
    pitchMm: text(t.pitchMm),
    threadDiameterMm: text(t.threadDiameterMm),
    materials: (t.materials ?? []).map(rowDraft),
  };
}

function rowDraft(m: MaterialSetting): Draft['materials'][number] {
  return {
    material: m.material,
    notes: m.notes ?? '',
    feedRateMmPerMin: text(m.feedRateMmPerMin),
    plungeRateMmPerMin: text(m.plungeRateMmPerMin),
    depthPerPassMm: text(m.depthPerPassMm),
    stepoverPercent: text(m.stepoverPercent),
    spindleRpm: text(m.spindleRpm),
  };
}

function fromDraft(d: Draft) {
  const vbit = d.type === 'v-bit';
  return {
    id: d.id,
    name: d.name.trim(),
    type: d.type,
    diameterMm: num(d.diameterMm),
    flutes: num(d.flutes),
    feedRateMmPerMin: num(d.feedRateMmPerMin),
    plungeRateMmPerMin: num(d.plungeRateMmPerMin),
    depthPerPassMm: num(d.depthPerPassMm),
    stepoverPercent: stepoverPercent(d.stepoverPercent, num(d.diameterMm)),
    spindleRpm: num(d.spindleRpm),
    angleDeg: vbit ? num(d.angleDeg) : null,
    tipDiameterMm: vbit ? (num(d.tipDiameterMm) ?? 0) : null,
    pitchMm: d.type === 'thread-mill' ? num(d.pitchMm) : null,
    threadDiameterMm: d.type === 'thread-mill' ? num(d.threadDiameterMm) : null,
    notes: d.notes?.trim() || null,
    materials: d.materials
      .filter((m) => m.material.trim())
      .map((m) => ({
        material: m.material.trim(),
        feedRateMmPerMin: num(m.feedRateMmPerMin),
        plungeRateMmPerMin: num(m.plungeRateMmPerMin),
        depthPerPassMm: num(m.depthPerPassMm),
        stepoverPercent: stepoverPercent(m.stepoverPercent, num(d.diameterMm)),
        spindleRpm: num(m.spindleRpm),
        notes: m.notes.trim() || null,
      })),
  };
}

/** A new tool id from its name ("6 mm Flat" → "6-mm-flat"), unique in the library. */
function newId(name: string, tools: Tool[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'tool';
  let id = base;
  for (let i = 2; tools.some((t) => t.id === id); i++) id = `${base}-${i}`;
  return id;
}

function ToolEditor({
  tool,
  isNew,
  installed,
  onDone,
}: {
  tool: Tool;
  isNew: boolean;
  installed: boolean;
  onDone: () => void;
}) {
  const { state, act } = useStore();
  const tools = state?.workspace.tools ?? [];
  const library = state?.workspace.materials ?? DEFAULT_MATERIALS;
  const [d, setD] = useState<Draft>(() => toDraft(tool));
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const setRow = (i: number, patch: Partial<Draft['materials'][number]>) =>
    set({ materials: d.materials.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const prefix = `tool-${tool.id || 'new'}`;

  const numField = (key: NumKey, label: string, unit: string, title?: string) => (
    <div className="space-y-0.5">
      <Label htmlFor={`${prefix}-${key}`} title={title}>
        {label} <span className="opacity-60">{unit}</span>
      </Label>
      <Input
        id={`${prefix}-${key}`}
        className="h-7 font-mono"
        inputMode="decimal"
        title={title}
        value={d[key]}
        onChange={(e) => set({ [key]: e.target.value } as Partial<Draft>)}
      />
    </div>
  );

  const addPresets = () => {
    const diameter = num(d.diameterMm);
    if (!diameter) return;
    const have = new Set(d.materials.map((m) => normalizeMaterial(m.material)));
    const rows = presetMaterials({
      type: d.type,
      diameterMm: diameter,
      feedRateMmPerMin: num(d.feedRateMmPerMin),
      plungeRateMmPerMin: num(d.plungeRateMmPerMin),
      depthPerPassMm: num(d.depthPerPassMm),
    }, library).filter((m) => !have.has(normalizeMaterial(m.material)));
    set({ materials: [...d.materials, ...rows.map(rowDraft)] });
  };

  const save = () => {
    const input = fromDraft({ ...d, id: isNew ? newId(d.name, tools) : d.id });
    void act(() => api.action('save_tool', input), `${input.name} saved`).then(
      (r) => r && onDone(),
    );
  };
  const remove = () => {
    if (!window.confirm(`Delete ${tool.name} from the tool library?`)) return;
    void act(() => api.action('delete_tool', { id: tool.id }), `${tool.name} deleted`).then(
      (r) => r && onDone(),
    );
  };

  return (
    <div className="mt-2 space-y-2 rounded border bg-muted/30 p-2" data-testid={`${prefix}-editor`}>
      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-2 space-y-0.5">
          <Label htmlFor={`${prefix}-name`}>Name</Label>
          <Input
            id={`${prefix}-name`}
            className="h-7"
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </div>
        <div className="space-y-0.5">
          <Label htmlFor={`${prefix}-type`}>Type</Label>
          <Select
            id={`${prefix}-type`}
            className="h-7 w-full"
            value={d.type}
            onChange={(e) => set({ type: e.target.value })}
          >
            <option value="flat-end-mill">Flat end mill</option>
            <option value="ball-end-mill">Ball end mill</option>
            <option value="v-bit">V-bit</option>
            <option value="thread-mill">Thread mill</option>
          </Select>
        </div>
        {numField('diameterMm', 'Diameter', 'mm')}
        {numField('flutes', 'Flutes', '')}
        {numField(
          'spindleRpm',
          'Spindle',
          'rpm',
          'Recommended speed. A note only: you set the spindle by hand.',
        )}
        {d.type === 'v-bit' && (
          <>
            {numField(
              'angleDeg',
              'Angle',
              '°',
              'Included angle; adjustable bits: the current setting',
            )}
            {numField('tipDiameterMm', 'Tip', 'mm', '0 for a sharp tip')}
          </>
        )}
        {d.type === 'thread-mill' && (
          <>
            {numField('pitchMm', 'Pitch', 'mm', 'Thread pitch: M6 has 1 mm')}
            {numField(
              'threadDiameterMm',
              'Thread',
              'mm',
              'Major diameter of the inside thread, M6: 6. One tool entry per thread size, as in Estlcam',
            )}
          </>
        )}
      </div>
      <p className="text-[11px] font-medium">Default cutting data</p>
      <div className="grid grid-cols-4 gap-2">
        {numField('feedRateMmPerMin', 'Feed', 'mm/min')}
        {numField('plungeRateMmPerMin', 'Plunge', 'mm/min')}
        {numField('depthPerPassMm', 'Depth/pass', 'mm', 'How far the tool goes down per pass')}
        {numField(
          'stepoverPercent',
          'Stepover',
          '%',
          'Share of the diameter for pockets, or a distance like 0,5mm; on a V-bit it spaces the carve floor passes. Empty = 40 %',
        )}
      </div>

      <div className="flex items-center gap-2">
        <p className="flex-1 text-[11px] font-medium">Per material</p>
        <Button size="sm" variant="outline" className="h-6" onClick={addPresets}>
          Add presets
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-6"
          onClick={() =>
            set({
              materials: [...d.materials, rowDraft({ material: '' })],
            })
          }
        >
          Add material
        </Button>
      </div>
      {d.materials.length > 0 ? (
        <table className="w-full table-fixed text-[11px]">
          <thead className="text-muted-foreground">
            <tr>
              <th className="w-[28%] text-left font-normal">Material</th>
              {ROW_KEYS.map(([k, label, unit]) => (
                <th key={k} className="text-left font-normal" title={unit}>
                  {label}
                </th>
              ))}
              <th className="w-4" />
            </tr>
          </thead>
          <tbody>
            {d.materials.map((m, i) => (
              <tr key={i} title={m.notes || undefined}>
                <td className="pr-1">
                  <Input
                    aria-label="Material"
                    className="h-6 text-[11px]"
                    list="material-suggestions"
                    value={m.material}
                    onChange={(e) => setRow(i, { material: e.target.value })}
                  />
                </td>
                {ROW_KEYS.map(([k, label]) => (
                  <td key={k} className="pr-1">
                    <Input
                      aria-label={`${m.material} ${label}`}
                      className="h-6 w-full font-mono text-[11px]"
                      inputMode="decimal"
                      placeholder={d[k] || '—'}
                      value={m[k]}
                      onChange={(e) => setRow(i, { [k]: e.target.value })}
                    />
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="px-1 text-muted-foreground hover:text-danger"
                    aria-label={`Remove ${m.material || 'row'}`}
                    onClick={() => set({ materials: d.materials.filter((_, j) => j !== i) })}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          No material rows: jobs use the defaults above for every material.
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">
        An empty field in a material row uses the default. The presets are starting values; test on
        scrap and adjust them.
      </p>
      <div className="space-y-0.5">
        <Label htmlFor={`${prefix}-notes`}>Notes</Label>
        <Input
          id={`${prefix}-notes`}
          className="h-7"
          value={d.notes ?? ''}
          onChange={(e) => set({ notes: e.target.value })}
        />
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={save} disabled={!d.name.trim() || !num(d.diameterMm)}>
          Save tool
        </Button>
        <Button size="sm" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        {!isNew && (
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            disabled={installed}
            title={installed ? 'Install another tool first' : undefined}
            onClick={remove}
          >
            Delete
          </Button>
        )}
      </div>
    </div>
  );
}

const BLANK: Tool = {
  id: '',
  name: '',
  type: 'flat-end-mill',
  diameterMm: 3,
  feedRateMmPerMin: null,
  plungeRateMmPerMin: null,
  depthPerPassMm: null,
  materials: [],
};

export function ToolLibrary() {
  const { state, act } = useStore();
  const ws = state?.workspace;
  const [editing, setEditing] = useState<string | null>(null);
  if (!ws) return null;
  const material = ws.workpiece.material;
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
        Tool library
      </h3>
      <datalist id="material-suggestions">
        {materialSuggestions(ws.tools, ws.materials ?? DEFAULT_MATERIALS).map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <ul className="space-y-1">
        {ws.tools.map((t) => {
          const installed = ws.installedTool?.id === t.id;
          const row = (t.materials ?? []).find(
            (m) => material && normalizeMaterial(m.material) === normalizeMaterial(material),
          );
          const v = (k: RowKey) => row?.[k] ?? t[k] ?? '—';
          return (
            <li key={t.id} className="rounded border px-2 py-1.5">
              <div className="flex items-center gap-2">
                <span className="flex-1">
                  {t.name}
                  <span
                    className="ml-2 font-mono text-[11px] text-muted-foreground"
                    title={row ? `Values for ${row.material}` : 'Tool defaults'}
                  >
                    Ø{t.diameterMm} · F{v('feedRateMmPerMin')} · P{v('plungeRateMmPerMin')} · DOC{' '}
                    {v('depthPerPassMm')}
                    {row ? ` (${row.material})` : ''}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6"
                  aria-expanded={editing === t.id}
                  onClick={() => setEditing(editing === t.id ? null : t.id)}
                >
                  Edit
                </Button>
                {installed ? (
                  <Badge tone="ok">installed</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6"
                    onClick={() =>
                      act(
                        () => api.action('install_tool', { toolId: t.id }),
                        `Installed ${t.name}. Z must be referenced again.`,
                      )
                    }
                  >
                    Install
                  </Button>
                )}
              </div>
              {editing === t.id && (
                <ToolEditor
                  tool={t}
                  isNew={false}
                  installed={installed}
                  onDone={() => setEditing(null)}
                />
              )}
            </li>
          );
        })}
      </ul>
      {editing === '' ? (
        <ToolEditor tool={BLANK} isNew installed={false} onDone={() => setEditing(null)} />
      ) : (
        <Button size="sm" variant="outline" onClick={() => setEditing('')}>
          Add tool
        </Button>
      )}
      <p className="text-[11px] text-muted-foreground">
        Changing the tool invalidates the Z reference and any approval. Tool changes inside jobs
        (M6) are not supported; guided tool changes are planned.
      </p>
    </section>
  );
}
