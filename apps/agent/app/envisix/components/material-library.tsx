import { DEFAULT_MATERIALS } from '@envisix/shared';
import { useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { Input } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import type { Material } from '@/envisix/lib/types';
import { useStore } from '@/envisix/state/store';

/** Text of a number field; empty = no value. */
const text = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const num = (s: string): number | null => {
  const v = Number(s.replace(',', '.'));
  return s.trim() === '' || !Number.isFinite(v) ? null : v;
};

interface Draft {
  name: string;
  feedFactor: string;
  /** Shown in percent of the diameter (stored as a share). */
  depthPercent: string;
  stepoverPercent: string;
  spindleRpm: string;
  notes: string;
}

const toDraft = (m: Material): Draft => ({
  name: m.name,
  feedFactor: text(m.feedFactor),
  depthPercent: text(Math.round(m.depthPerPassOfDiameter * 1000) / 10),
  stepoverPercent: text(m.stepoverPercent),
  spindleRpm: text(m.spindleRpm),
  notes: m.notes ?? '',
});

const NEW: Draft = {
  name: '',
  feedFactor: '1',
  depthPercent: '33',
  stepoverPercent: '40',
  spindleRpm: '',
  notes: '',
};

const COLUMNS: [keyof Draft, string, string][] = [
  ['feedFactor', 'Feed ×', 'Feed and plunge feed as a factor of the tool defaults'],
  ['depthPercent', 'Depth/pass % Ø', 'Depth per pass in percent of the tool diameter'],
  ['stepoverPercent', 'Stepover %', 'Stepover for pockets in percent of the tool diameter'],
  ['spindleRpm', 'Spindle rpm', 'Recommended speed; a note only, you set the spindle by hand'],
];

/**
 * The material library for every tool: names the workpiece and the tool rows use, and the starting
 * values that "Add presets" in a tool turns into rows. The cutting data that applies stays in the
 * tool rows.
 */
export function MaterialLibrary() {
  const { state, act } = useStore();
  const ws = state?.workspace;
  const materials = ws?.materials ?? DEFAULT_MATERIALS;
  // Row being edited: its original name, or '' for a new material.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(NEW);
  if (!ws) return null;
  const inUse = (name: string) => name.toLowerCase() === ws.workpiece.material.toLowerCase();
  const rowsInTools = (name: string) =>
    ws.tools.filter((t) => t.materials?.some((r) => r.material.toLowerCase() === name.toLowerCase()))
      .length;

  const start = (m: Material | null) => {
    setEditing(m ? m.name : '');
    setDraft(m ? toDraft(m) : NEW);
  };
  const save = () => {
    const depth = num(draft.depthPercent);
    const input = {
      name: draft.name.trim(),
      ...(editing ? { previousName: editing } : {}),
      feedFactor: num(draft.feedFactor) ?? 1,
      depthPerPassOfDiameter: depth !== null ? depth / 100 : 0.33,
      stepoverPercent: num(draft.stepoverPercent) ?? 40,
      spindleRpm: num(draft.spindleRpm),
      notes: draft.notes.trim() || null,
    };
    void act(() => api.action('save_material', input), `${input.name} saved`).then((r) => {
      if (r) setEditing(null);
    });
  };
  const remove = (m: Material) => {
    const tools = rowsInTools(m.name);
    const extra = tools > 0 ? ` Its rows in ${tools} tool(s) are removed as well.` : '';
    if (!window.confirm(`Delete ${m.name} from the material library?${extra}`)) return;
    void act(() => api.action('delete_material', { name: m.name }), `${m.name} deleted`);
  };

  const editRow = (
    <tr data-testid="material-editor">
      <td className="pr-1">
        <Input
          aria-label="Material name"
          className="h-7"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </td>
      {COLUMNS.map(([key, label]) => (
        <td key={key} className="pr-1">
          <Input
            aria-label={label}
            className="h-7 font-mono"
            inputMode="decimal"
            value={draft[key]}
            onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
          />
        </td>
      ))}
      <td className="whitespace-nowrap">
        <Button size="sm" className="h-7" disabled={!draft.name.trim()} onClick={save}>
          Save
        </Button>
        <Button size="sm" variant="ghost" className="h-7" onClick={() => setEditing(null)}>
          Cancel
        </Button>
      </td>
    </tr>
  );

  return (
    <section className="space-y-2" aria-label="Materials">
      <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
        Materials
      </h3>
      <table className="w-full table-fixed text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th className="w-[24%] text-left font-normal">Name</th>
            {COLUMNS.map(([key, label, title]) => (
              <th key={key} className="text-left font-normal" title={title}>
                {label}
              </th>
            ))}
            <th className="w-[22%]" />
          </tr>
        </thead>
        <tbody>
          {materials.map((m) =>
            editing === m.name ? (
              <FragmentRow key={m.name} row={editRow} notes={draft.notes} setNotes={(notes) => setDraft({ ...draft, notes })} />
            ) : (
              <tr key={m.name} className="border-t" title={m.notes ?? undefined}>
                <td className="truncate py-1 font-medium">
                  {m.name}
                  {inUse(m.name) && (
                    <span className="ml-1 text-[10px] text-muted-foreground">(workpiece)</span>
                  )}
                </td>
                <td className="font-mono">{m.feedFactor}</td>
                <td className="font-mono">{Math.round(m.depthPerPassOfDiameter * 1000) / 10}</td>
                <td className="font-mono">{m.stepoverPercent}</td>
                <td className="font-mono">{m.spindleRpm ?? '—'}</td>
                <td className="whitespace-nowrap text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6"
                    disabled={editing !== null}
                    onClick={() => start(m)}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6"
                    disabled={editing !== null || inUse(m.name)}
                    title={inUse(m.name) ? 'The workpiece uses this material' : undefined}
                    onClick={() => remove(m)}
                  >
                    Delete
                  </Button>
                </td>
              </tr>
            ),
          )}
          {editing === '' && (
            <FragmentRow row={editRow} notes={draft.notes} setNotes={(notes) => setDraft({ ...draft, notes })} />
          )}
        </tbody>
      </table>
      {editing === null && (
        <Button size="sm" variant="outline" onClick={() => start(null)}>
          Add material
        </Button>
      )}
      <p className="text-[11px] text-muted-foreground">
        Starting values relative to a tool&apos;s defaults. &quot;Add presets&quot; in a tool turns
        them into its material rows; the cutting data that applies stays in those rows. Renaming a
        material renames it in every tool and on the workpiece.
      </p>
    </section>
  );
}

/** The edit row plus a notes field under it. */
function FragmentRow({
  row,
  notes,
  setNotes,
}: {
  row: React.ReactNode;
  notes: string;
  setNotes(notes: string): void;
}) {
  return (
    <>
      {row}
      <tr>
        <td colSpan={6} className="pb-2">
          <Input
            aria-label="Notes"
            placeholder="Notes"
            className="h-7"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </td>
      </tr>
    </>
  );
}
