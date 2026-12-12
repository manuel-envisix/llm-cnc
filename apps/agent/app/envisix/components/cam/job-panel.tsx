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
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';
import type { ArtworkModel } from '@/envisix/components/cam/use-artwork';

interface TileJob {
  tile: number;
  jobId: string;
  name: string;
  moveBoardMm: number;
  step: string;
  validation: { ok: boolean };
}

/**
 * A drawing wider than the machine reaches (B-36): one job per tile, the board moved by the pitch
 * between them. Objects across a tile edge are refused by the server.
 */
function TileJobs({ busy }: { busy: boolean }) {
  const { act } = useStore();
  const [pitch, setPitch] = useState<number | null>(null);
  const [made, setMade] = useState<{ pitchMm: number; jobs: TileJob[] } | null>(null);
  const create = async () => {
    const r = await act(() =>
      api.action<{ pitchMm: number; jobs: TileJob[] }>('create_tile_jobs', {
        ...(pitch ? { pitchMm: pitch } : {}),
      }),
    );
    if (r) setMade(r);
  };
  return (
    <div className="space-y-1.5 text-xs">
      <p className="text-muted-foreground">
        For a drawing wider than the X travel: one job per tile; move the board by the tile width
        between the jobs.
      </p>
      <div className="flex items-center gap-2">
        <span>Tile width</span>
        <NumberField
          aria-label="Tile width in mm"
          className="w-20"
          value={pitch}
          placeholder="X travel"
          disabled={busy}
          onCommit={(v) => setPitch(v)}
        />
        <span>mm</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void create()}>
          Create tile jobs
        </Button>
      </div>
      {made && (
        <ol className="list-decimal space-y-1 pl-4">
          {made.jobs.map((j) => (
            <li key={j.jobId}>
              <span className="font-medium">{j.name}</span>
              {j.validation.ok ? '' : ' (validation: see Jobs)'}. {j.step}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** A collapsible group of the job panel. */
/**
 * Angle correction (Estlcam "Winkelkorrektur") for a board that lies askew: touch the front edge
 * with the tool at a left and at a right point; the angle of the line between them turns the job
 * about X0 Y0. The angle can also be typed.
 */
function AngleCorrection({
  value,
  center,
  busy,
  onChange,
}: {
  value: number;
  center: [number, number];
  busy: boolean;
  onChange(change: { rotationDeg?: number; rotationCenterMm?: [number, number] | null }): void;
}) {
  const [first, setFirst] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const here = async () => {
    const p = await api.action<{ work: { x: number; y: number } | null }>(
      'get_machine_position',
      {},
    );
    if (!p.work) throw new Error('The work position is not known: set the zero first');
    return p.work;
  };
  const run = async (step: () => Promise<void>) => {
    setError(null);
    try {
      await step();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const measure = () =>
    run(async () => {
      const p = await here();
      if (!first) {
        setFirst(p);
        return;
      }
      setFirst(null);
      if (Math.abs(p.x - first.x) < 20) {
        throw new Error('Touch the two points at least 20 mm apart along the edge');
      }
      const deg = (Math.atan2(p.y - first.y, p.x - first.x) * 180) / Math.PI;
      onChange({ rotationDeg: Math.round(deg * 1000) / 1000 });
    });
  const round = (v: number) => Math.round(v * 100) / 100;
  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center gap-2">
        <NumberField
          aria-label="Angle correction in degrees"
          className="w-20"
          value={value}
          min={-45}
          disabled={busy}
          onCommit={(v) => onChange({ rotationDeg: v ?? 0 })}
        />
        <span>°</span>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          title="Touch the front edge with the tool, click; move along the edge, touch again, click"
          onClick={() => void measure()}
        >
          {first ? 'Second point' : 'First point'}
        </Button>
      </div>
      <div className="flex items-center gap-1.5">
        <span title="The point the job turns about, in work coordinates">About X</span>
        <NumberField
          aria-label="Pivot X in mm"
          className="w-16"
          value={center[0]}
          disabled={busy}
          onCommit={(v) => onChange({ rotationCenterMm: [v ?? 0, center[1]] })}
        />
        <span>Y</span>
        <NumberField
          aria-label="Pivot Y in mm"
          className="w-16"
          value={center[1]}
          disabled={busy}
          onCommit={(v) => onChange({ rotationCenterMm: [center[0], v ?? 0] })}
        />
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-1.5"
          disabled={busy}
          title="Turn about the point where the tool stands now (work coordinates)"
          onClick={() =>
            void run(async () => {
              const p = await here();
              onChange({ rotationCenterMm: [round(p.x), round(p.y)] });
            })
          }
        >
          Tool position
        </Button>
        {(center[0] !== 0 || center[1] !== 0) && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-1.5"
            disabled={busy}
            onClick={() => onChange({ rotationCenterMm: null })}
          >
            X0 Y0
          </Button>
        )}
      </div>
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}

function Group({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-b">
      <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-semibold">{title}</summary>
      <div className="space-y-2 px-3 pb-3">{children}</div>
    </details>
  );
}

/** Why the job cannot be created yet, or null. */
export function jobBlocked(model: ArtworkModel): string | null {
  const { data, workpiece } = model;
  if (!data) return 'No drawing';
  if (data.shapes.some((s) => s.depthSource === 'missing'))
    return 'Set a depth for the yellow objects or a job depth first (Job settings)';
  if (data.shapes.some((x) => THROUGH.includes(x.mode)) && !workpiece?.spoilboard)
    return 'Cutting through needs a spoilboard (Tools)';
  if (!data.shapes.some((s) => s.mode !== 'skip')) return 'No objects yet: pick an operation and click contours';
  return null;
}

/**
 * Job-wide settings (the Job dialog): zero point, size, default depth, cutting data, through
 * cuts, path options, layers and order, hints and the jobs per tool.
 */
export function JobPanel({
  model,
  placingZero,
  onPlaceZero,
}: {
  model: ArtworkModel;
  placingZero: boolean;
  onPlaceZero(on: boolean): void;
}) {
  const navigate = useNavigate();
  const { state } = useStore();
  const machineSafeZ = state?.profile.safety.defaultSafeZMm ?? null;
  const { data, busy, update, createJob, vbit, tool, workpiece } = model;
  if (!data) return null;
  const through = data.shapes.some((x) => THROUGH.includes(x.mode));
  const spoilboard = workpiece?.spoilboard ?? null;

  return (
    <div aria-label="Job" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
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
              <option value="stock">Workpiece front-left corner</option>
              <option value="stock-centre">Workpiece centre</option>
              <option value="front-left">Drawing front-left</option>
              <option value="centre">Drawing centre</option>
              {data.origin === 'point' && <option value="point">Clicked point</option>}
              <option value="click">Click in the drawing…</option>
            </select>
          </label>
          <div className="flex items-center gap-2 text-xs">
            <span className="flex-1 text-muted-foreground" data-testid="artwork-stock-state">
              {data.stockPinned
                ? 'The workpiece stays where it is; objects move on it.'
                : 'The workpiece is centred on what is cut.'}
            </span>
            {data.stockPinned && (
              <button
                type="button"
                data-testid="artwork-stock-centre"
                className="h-7 rounded-md border px-2 hover:bg-muted disabled:opacity-50"
                disabled={busy}
                title="Place the workpiece centred on everything that is cut again"
                onClick={() => void update({ stockAtMm: null })}
              >
                Centre on workpiece
              </button>
            )}
          </div>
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
              finishMm={data.finishMm ?? 0}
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
            <label
              className="mt-1.5 grid grid-cols-[1fr_7rem] items-center gap-2 text-xs"
              title="Travel height above the stock top between cuts (Estlcam: Sicherheitshöhe). Lower saves time; clamps and screws must stay below it. Empty = the machine setting."
            >
              <span>Safety height (mm)</span>
              <NumberField
                aria-label="Safety height"
                value={data.safeZMm ?? null}
                placeholder={machineSafeZ !== null ? `${machineSafeZ} machine` : 'machine'}
                min={0.999}
                disabled={busy}
                onCommit={(v) => void update({ safeZMm: v === null ? null : Math.min(50, v) })}
              />
            </label>
          </Group>
        )}

        <Group title="Path">
          <PathOptions
            direction={data.direction}
            rampMm={data.rampMm}
            rampAngleDeg={data.rampAngleDeg ?? 0}
            leadInMm={data.leadInMm}
            arcs={data.arcs}
            busy={busy}
            onChange={(change) => void update(change)}
          />
        </Group>

        <Group title="Tiles (larger than the machine)">
          <TileJobs busy={busy} />
        </Group>

        <Group title="Angle correction">
          <AngleCorrection
            value={data.rotationDeg ?? 0}
            center={data.rotationCenterMm ?? [0, 0]}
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
