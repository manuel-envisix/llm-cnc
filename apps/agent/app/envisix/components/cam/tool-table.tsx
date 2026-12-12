import { cuttingData } from '@envisix/shared';
import { Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { fmt } from '@/envisix/components/artwork/cutting-controls';
import type { Artwork } from '@/envisix/components/artwork/model';
import { api } from '@/envisix/lib/api';
import type { Tool, Workpiece } from '@/envisix/lib/types';
import { cn } from '@/envisix/lib/utils';

/**
 * Tool table at the top right, like Estlcam's: every tool of the library with its cutting data
 * for the parameter set (the workpiece material). A click on a row plans the drawing with that
 * tool (red, as in Estlcam). The dot marks the installed tool: changing it is a machine step on
 * the Tools page, and the machine refuses a job until its tool is installed. With objects
 * selected, a click asks first whether the tool is for them only (Estlcam does the same).
 */
export function ToolTable({
  artwork,
  installed,
  workpiece,
  busy,
  selected = 0,
  onMaterial,
  onTool,
  onToolForSelection,
}: {
  artwork: Artwork;
  installed: Tool | null;
  workpiece: Workpiece | undefined;
  busy: boolean;
  /** Number of selected objects. */
  selected?: number;
  onMaterial(material: string): void;
  onTool(toolId: string): void;
  onToolForSelection?(toolId: string): void;
}) {
  const navigate = useNavigate();
  /** The tool clicked while objects were selected, waiting for the answer. */
  const [asking, setAsking] = useState<Tool | null>(null);
  useEffect(() => setAsking(null), [selected]);
  const click = (t: Tool, on: boolean) => {
    if (busy) return;
    if (selected > 0 && onToolForSelection) setAsking(t);
    else if (!on) onTool(t.id);
  };
  const [tools, setTools] = useState<Tool[]>([]);
  const [materials, setMaterials] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void api
      .action<Tool[]>('list_tools', {})
      .then((t) => live && setTools(t))
      .catch(() => undefined);
    void api
      .action<{ name: string }[]>('list_materials', {})
      .then((m) => live && setMaterials(m.map((x) => x.name)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [installed?.id]);

  const material = workpiece?.material ?? null;
  const rows = tools.length ? tools : installed ? [installed] : [];
  const head = 'px-1.5 py-0.5 text-left font-medium';
  return (
    <section
      aria-label="Tools"
      data-testid="cam-tool-row"
      className="pointer-events-auto rounded-lg border border-line-strong bg-[oklch(0.92_0.003_250)] p-1 text-xs shadow-sm"
    >
      <div className="flex items-center justify-end gap-1 px-1 pb-1">
        <label
          className="flex items-center gap-1"
          title="Parameter set (Parametersatz): the workpiece material picks the cutting data row of each tool"
        >
          <span className="text-muted-foreground">Parameter set:</span>
          <select
            aria-label="Parameter set"
            className="h-6 rounded border bg-white px-1 text-xs"
            value={material ?? ''}
            disabled={busy || !workpiece}
            onChange={(e) => onMaterial(e.target.value)}
          >
            {material && !materials.includes(material) && <option value={material}>{material}</option>}
            {materials.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      </div>
      {asking && (
        <div
          className="mb-1 flex flex-wrap items-center gap-1 rounded border border-[oklch(0.75_0.1_25)] bg-white px-1.5 py-1"
          role="dialog"
          aria-label="Apply tool"
          data-testid="cam-tool-apply"
        >
          <span className="flex-1">
            Use {asking.name} for the {selected === 1 ? 'selected object' : `${selected} selected objects`}?
          </span>
          <button
            type="button"
            className="rounded border bg-[oklch(0.88_0.07_25)] px-1.5"
            onClick={() => {
              onToolForSelection?.(asking.id);
              setAsking(null);
            }}
          >
            Selected objects
          </button>
          <button
            type="button"
            className="rounded border px-1.5"
            onClick={() => {
              onTool(asking.id);
              setAsking(null);
            }}
          >
            Whole drawing
          </button>
          <button type="button" className="px-1 text-muted-foreground" onClick={() => setAsking(null)}>
            Cancel
          </button>
        </div>
      )}
      <div className="max-h-28 overflow-auto rounded border bg-white">
        <table className="w-full font-mono text-[11px]">
          <thead className="sticky top-0 bg-[oklch(0.96_0_0)] font-sans text-muted-foreground">
            <tr>
              <th className="px-1">
                <button
                  type="button"
                  onClick={() => navigate('/workshop')}
                  title="Tools page: install another tool or edit cutting data"
                  aria-label="Open the Tools page"
                >
                  <Wrench className="size-3.5 text-[oklch(0.55_0.17_255)]" />
                </button>
              </th>
              <th className={head}>Nr</th>
              <th className={head}>Name</th>
              <th className={head} title="Diameter">Ø</th>
              <th className={head} title="Depth per pass (Zustellung)">Z+</th>
              <th className={head} title="V-bit angle">∠</th>
              <th className={head} title="Feed XY">Fxy</th>
              <th className={head} title="Plunge feed">Fz</th>
              <th className={head} title="Spindle speed (note, set by hand)">S</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t, i) => {
              const on = t.id === (artwork.toolId ?? installed?.id);
              const isInstalled = t.id === installed?.id;
              const c = cuttingData(
                t,
                material,
                on
                  ? {
                      feedRateMmPerMin: artwork.feedRateMmPerMin,
                      depthPerPassMm: artwork.depthPerPassMm,
                    }
                  : {},
              );
              return (
                <tr
                  key={t.id}
                  className={cn(
                    'cursor-pointer border-t',
                    on ? 'bg-[oklch(0.88_0.07_25)]' : 'text-muted-foreground hover:bg-muted/60',
                  )}
                  title={`${on ? 'The drawing is planned with this tool' : selected > 0 ? 'Click: use this tool for the selected objects or the drawing' : 'Click: plan the drawing with this tool'}. ${isInstalled ? 'Installed in the spindle.' : 'Not installed: the machine runs the job only after you install it on the Tools page.'}`}
                  aria-current={on || undefined}
                  onClick={() => click(t, on)}
                >
                  <td className="px-1 font-sans" aria-label={isInstalled ? 'installed' : undefined}>
                    {isInstalled ? '●' : ''}
                  </td>
                  <td className="px-1.5">{i + 1}</td>
                  <td className="max-w-40 truncate px-1.5 font-sans">{t.name}</td>
                  <td className="px-1.5">{fmt(t.diameterMm)}</td>
                  <td className="px-1.5">{c.depthPerPassMm !== null ? fmt(c.depthPerPassMm) : '—'}</td>
                  <td className="px-1.5">{t.angleDeg ? `${fmt(t.angleDeg)}°` : '—'}</td>
                  <td className="px-1.5">{c.feedRateMmPerMin ?? '—'}</td>
                  <td className="px-1.5">{c.plungeRateMmPerMin ?? '—'}</td>
                  <td className="px-1.5">{c.spindleRpm ?? '—'}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-2 py-1 font-sans text-muted-foreground">
                  No tool installed. Install one on the Tools page.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
