import { Lightbulb } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/envisix/components/ui/button';
import { Input, Label } from '@/envisix/components/ui/input';
import { THROUGH, type Artwork } from '@/envisix/components/artwork/model';
import {
  CutOrder,
  CutThrough,
  CuttingOverrides,
  LayerModes,
  PathOptions,
  fmt,
} from '@/envisix/components/artwork/cutting-controls';
import { NumberField } from '@/envisix/components/cam/number-field';
import type { ArtworkModel } from '@/envisix/components/cam/use-artwork';

/** A collapsible group of the job panel. */
function Group({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-b">
      <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-semibold">{title}</summary>
      <div className="space-y-2 px-3 pb-3">{children}</div>
    </details>
  );
}

/**
 * Job-wide settings below the object properties: zero point, size, default depth, cutting data,
 * through cuts, path options, layers and order, and the Create job button.
 */
export function JobPanel({
  model,
  placingZero,
  onPlaceZero,
  children,
}: {
  model: ArtworkModel;
  placingZero: boolean;
  onPlaceZero(on: boolean): void;
  /** Shown above the job groups in the same scroll area (object properties). */
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const { data, busy, update, createJob, vbit, tool, workpiece } = model;
  if (!data) return null;
  const through = data.shapes.some((x) => THROUGH.includes(x.mode));
  const spoilboard = workpiece?.spoilboard ?? null;
  const missing = data.shapes.filter((s) => s.depthSource === 'missing');
  const blocked = missing.length > 0 ? 'Set a depth for the yellow objects or a job depth first' : through && !spoilboard ? 'Cutting through needs a spoilboard (Tools)' : null;

  return (
    <div aria-label="Job" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {children}
        <Group title="Zero point and size" open>
          <label
            className="flex items-center gap-2 text-xs"
            title="Where X0 Y0 of the job lies (Nullpunkt). Set the machine's work zero at that point."
          >
            <span className="w-14 text-muted-foreground">X0 Y0</span>
            <select
              data-testid="artwork-origin"
              className="h-7 flex-1 rounded-md border bg-background px-1 text-xs"
              disabled={busy}
              value={placingZero ? 'click' : (data.origin ?? 'stock')}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'click') return onPlaceZero(true);
                onPlaceZero(false);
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
          {(data.origin === 'point' || placingZero) && (
            <ZeroPointFields
              zero={data.zeroMm ?? [0, 0]}
              placing={placingZero}
              busy={busy}
              onSet={(point) => {
                onPlaceZero(false);
                void update({ originPoint: point });
              }}
            />
          )}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-0.5">
              <Label htmlFor="artwork-width">Width (mm, max {data.maxWidthMm})</Label>
              <NumberField
                id="artwork-width"
                value={data.widthMm}
                disabled={busy}
                onCommit={(v) => v && void update({ widthMm: v })}
              />
            </div>
            <div className="space-y-0.5">
              <Label
                htmlFor="artwork-depth"
                title="Depth for every engraving object without its own depth (Frästiefe)"
              >
                {vbit ? 'Max depth (mm)' : 'Job depth (mm)'}
              </Label>
              <NumberField
                id="artwork-depth"
                value={data.depthChosen ? data.depthMm : null}
                placeholder={data.depthRequired ? 'choose' : data.depthMm ? fmt(data.depthMm) : ''}
                disabled={busy}
                onCommit={(v) => v && void update({ depthMm: v })}
              />
              {vbit && (
                <button
                  type="button"
                  className="text-[11px] text-teal-ink hover:underline"
                  onClick={() => void update({ depthMm: data.suggestedDepthMm })}
                >
                  Suggested: {fmt(data.suggestedDepthMm)} mm
                </button>
              )}
            </div>
          </div>
        </Group>

        {through && (
          <Group title="Cutting through" open>
            <CutThrough
              tabs={data.tabs}
              overcutMm={data.overcutMm}
              spoilboard={spoilboard}
              thicknessMm={workpiece?.thicknessMm ?? null}
              busy={busy}
              onChange={(change) => void update(change)}
              onOpenWorkpiece={() => navigate('/workshop')}
            />
          </Group>
        )}

        {tool && (
          <Group title="Cutting data">
            <CuttingOverrides
              artwork={data}
              tool={tool}
              material={workpiece?.material ?? null}
              busy={busy}
              onChange={(change) => void update(change)}
            />
          </Group>
        )}

        <Group title="Path">
          <PathOptions
            direction={data.direction}
            rampMm={data.rampMm}
            leadInMm={data.leadInMm}
            arcs={data.arcs}
            busy={busy}
            onChange={(change) => void update(change)}
          />
        </Group>

        <Group title="Layers and order">
          <LayerModes artwork={data} busy={busy} onChange={(change) => void update(change)} />
          <CutOrder artwork={data} busy={busy} onChange={(c) => void update(c)} />
        </Group>

        {data.recommendations.length > 0 && (
          <Group title="Hints">
            <ul className="space-y-1 text-xs">
              {data.recommendations.map((r) => (
                <li key={r} className="flex gap-1.5">
                  <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-teal-ink" />
                  {r}
                </li>
              ))}
            </ul>
          </Group>
        )}
      </div>

      {data.toolPlan.needsTwoTools && (
        <div
          className="border-t bg-warn-surface p-2 text-xs text-warn-ink"
          role="status"
          aria-label="Two tools needed"
        >
          This drawing needs two tools: a V-bit for the {data.toolPlan.vbitShapes} carved objects and
          a flat end mill for the other {data.toolPlan.flatShapes}. Create one job per tool, run the
          first, change the tool, then run the second.
          <span className="mt-1.5 flex gap-2">
            {(['vcarve', 'through'] as const).map((g) => (
              <Button
                key={g}
                size="sm"
                variant="outline"
                className="h-7 bg-panel"
                disabled={busy}
                onClick={() => void createJob(g)}
              >
                {data.groupJobs[g] ? 'Update' : 'Create'} {g === 'vcarve' ? 'carve' : 'cut-out'} job
              </Button>
            ))}
          </span>
        </div>
      )}
      <div className="flex items-center gap-2 border-t bg-panel p-2">
        <span className="flex-1 text-xs text-muted-foreground" title={blocked ?? undefined}>
          {blocked ?? (data.jobId ? 'Job linked' : 'Ready')}
        </span>
        <Button size="sm" disabled={busy || Boolean(blocked)} onClick={() => void createJob()}>
          {data.jobId ? 'Update job' : 'Create job'}
        </Button>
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
    <div className="space-y-1 text-xs" data-testid="zero-point-fields">
      <div className="flex items-center gap-2">
        {(['X', 'Y'] as const).map((axis, i) => (
          <label key={axis} className="flex items-center gap-1">
            {axis}
            <Input
              className="h-7 w-20 font-mono text-xs"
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
                e.stopPropagation();
              }}
            />
          </label>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {placing ? 'Click in the drawing, or type. ' : ''}Millimetres in the drawing; 0 0 is its
        front-left corner, negative values lie left of or in front of it.
      </p>
    </div>
  );
}
