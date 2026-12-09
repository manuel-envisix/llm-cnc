import { Check, Circle } from 'lucide-react';
import { useState } from 'react';
import { Panel } from '@/envisix/components/panel';
import { Button } from '@/envisix/components/ui/button';
import { Input, Select } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { restoreAndGo } from '@/envisix/lib/go-to-zero';
import type { ServerState } from '@/envisix/lib/types';
import { cn } from '@/envisix/lib/utils';
import { useStore } from '@/envisix/state/store';

function Step({
  done,
  label,
  children,
}: {
  done: boolean;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-2 py-1">
      {done ? (
        <Check className="size-4 shrink-0 text-ok" />
      ) : (
        <Circle className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className={cn('flex-1 text-sm', done && 'text-muted-foreground')}>{label}</span>
      {children}
    </li>
  );
}

/** Guided machine preparation: connect, home, and establish X/Y and Z work references. */
export function SetupPanel() {
  const { state, act } = useStore();
  const m = state?.machine;
  // Ready collapses the steps to one line. The operator can open them again.
  const [manual, setManual] = useState<boolean | null>(null);
  if (!state || !m) return <Panel title="Setup">Loading…</Panel>;
  const expanded = manual ?? !m.ready;
  const connected = !['DISCONNECTED', 'CONNECTION_LOST', 'CONNECTING'].includes(m.state);
  const idle = m.state === 'IDLE';

  return (
    <Panel
      title="Setup"
      actions={
        <>
          <span
            data-testid="setup-ready"
            className={cn('text-xs font-semibold', m.ready ? 'text-ok' : 'text-muted-foreground')}
          >
            {m.ready ? 'READY' : 'not ready'}
          </span>
          {m.ready && (
            <button
              type="button"
              aria-expanded={expanded}
              className="text-xs font-medium text-teal-ink underline"
              onClick={() => setManual(!expanded)}
            >
              {expanded ? 'Hide steps' : 'Show steps'}
            </button>
          )}
        </>
      }
    >
      {!expanded && (
        <p className="text-sm text-muted-text">
          Connected, referenced and work zero set. The machine is ready for a job.
        </p>
      )}
      <ol className={cn('space-y-0.5', !expanded && 'hidden')}>
        <Step done={connected} label="Connect controller">
          {!connected && (
            <Button
              size="sm"
              disabled={state.mode === 'hardware' && !state.armed}
              onClick={() => act(() => api.action('connect_machine'))}
            >
              Connect
            </Button>
          )}
        </Step>
        <Step
          done={m.flags.xyHomed}
          label={`Home X/Y${state.profile.homing.corner ? ` (${state.profile.homing.corner})` : ''}`}
        >
          <Button
            size="sm"
            variant={m.flags.xyHomed ? 'outline' : 'default'}
            disabled={!connected || !['IDLE', 'ALARM', 'CONNECTED_UNKNOWN'].includes(m.state)}
            onClick={() => act(() => api.action('home_machine'))}
          >
            Home
          </Button>
        </Step>
        {m.state === 'ALARM' && (
          <li className="py-1 pl-6">
            <Button
              size="sm"
              variant="warn"
              onClick={() => act(() => api.action('unlock_machine'))}
              title="$X — clears the alarm without homing; position stays unknown"
            >
              Unlock ($X)
            </Button>
          </li>
        )}
        {state.simulation && (
          <Step
            done={m.flags.xyHomed && m.flags.workOffsetValid}
            label="Move to stock front-left corner"
          >
            <Button
              size="sm"
              variant="secondary"
              disabled={!idle || !m.flags.xyHomed}
              onClick={() => act(() => api.action('sim_goto_stock_corner'))}
              title="Simulation helper: what you would do by jogging and eye on the real machine"
            >
              Go (sim)
            </Button>
          </Step>
        )}
        <Step done={m.flags.workOffsetValid} label="Set X/Y work zero here">
          <Button
            size="sm"
            variant={m.flags.workOffsetValid ? 'outline' : 'default'}
            disabled={!idle}
            onClick={() => act(() => api.action('set_work_zero', { axes: ['X', 'Y'] }))}
          >
            Zero X/Y
          </Button>
        </Step>
        <EdgeTouch state={state} idle={idle} />
        <SavedZero state={state} idle={idle} />
        <ZReference
          key={state.mode === 'hardware' ? `live:${state.live.serialPort}` : 'simulation'}
          state={state}
        />
      </ol>
      {!m.ready && m.notReadyReasons.length > 0 && connected && (
        <ul
          className="mt-2 space-y-0.5 border-t pt-2 text-xs text-muted-foreground"
          data-testid="not-ready-reasons"
        >
          {m.notReadyReasons.map((r) => (
            <li key={r}>• {r}</li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        Installed tool:{' '}
        <span className="text-foreground">{state.workspace.installedTool?.name ?? 'none'}</span>.
        Spindle is switched manually.
      </p>
    </Panel>
  );
}

/**
 * Touching off by hand (Estlcam "Antasten"): the tool touches the left or front edge of the
 * stock from outside, so the zero lies a tool radius, plus an optional sheet of paper, further in.
 */
function EdgeTouch({ state, idle }: { state: ServerState; idle: boolean }) {
  const { act } = useStore();
  const [paper, setPaper] = useState('0');
  const tool = state.workspace.installedTool;
  const paperMm = Math.max(0, Number(paper.replace(',', '.')) || 0);
  const touch = (axis: 'X' | 'Y') =>
    act(() =>
      api.action('set_work_zero', {
        axes: [axis],
        edges: axis === 'X' ? { X: 'left' } : { Y: 'front' },
        ...(paperMm ? { paperMm } : {}),
      }),
    );
  return (
    <li className="ml-6 flex flex-wrap items-center gap-1.5 py-0.5 text-xs text-muted-foreground">
      <span title="Touch the edge with the tool from outside; the zero lies a tool radius further in">
        Touch off by hand{tool ? ` (Ø ${tool.diameterMm} mm)` : ''}:
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={!idle || !tool}
        title="The tool touches the left edge of the stock from the left"
        onClick={() => touch('X')}
      >
        Left edge
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={!idle || !tool}
        title="The tool touches the front edge of the stock from the front"
        onClick={() => touch('Y')}
      >
        Front edge
      </Button>
      <label className="flex items-center gap-1" title="A sheet held between tool and stock">
        paper
        <Input
          className="h-7 w-14 text-xs"
          inputMode="decimal"
          aria-label="Paper thickness in mm"
          value={paper}
          onChange={(e) => setPaper(e.target.value)}
        />
        mm
      </label>
    </li>
  );
}

function ZReference({ state }: { state: ServerState }) {
  const { act } = useStore();
  const [method, setMethod] = useState<'probe' | 'manual'>(
    state.profile.probe.available ? 'probe' : 'manual',
  );
  const [plate, setPlate] = useState<string | null>(null);
  const [confirmedPosition, setConfirmedPosition] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { machine } = state;
  const available =
    machine.state === 'IDLE' && machine.flags.statusFresh && state.armed && !pending;
  const plateValue = plate ?? String(state.workspace.touchPlateThicknessMm ?? '');
  const thickness = Number(plateValue);
  const position = JSON.stringify([machine.status?.mpos, machine.installedToolId]);
  const canConfirm = available && Boolean(machine.installedToolId && machine.status);
  const confirmed = canConfirm && confirmedPosition === position;

  async function referenceZ() {
    setPending(true);
    setConfirmedPosition(null);
    try {
      await act(() =>
        method === 'manual'
          ? api.action('set_work_zero', { axes: ['Z'], confirmToolAtZZero: true })
          : api.action('probe_z', { touchPlateThicknessMm: thickness }),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <li>
      <div className="flex items-center gap-2 py-1">
        {machine.flags.zReferenced ? (
          <Check className="size-4 shrink-0 text-ok" />
        ) : (
          <Circle className="size-4 shrink-0 text-muted-foreground" />
        )}
        <label className="flex flex-1 items-center justify-between gap-2 text-sm">
          Z reference
          <Select
            aria-label="Z reference method"
            value={method}
            disabled={pending}
            onChange={(e) => {
              setMethod(e.target.value === 'manual' ? 'manual' : 'probe');
              setConfirmedPosition(null);
            }}
          >
            <option value="probe" disabled={!state.profile.probe.available}>
              Probe
            </option>
            <option value="manual">Manual</option>
          </Select>
        </label>
      </div>
      {method === 'probe' ? (
        <div className="space-y-1.5">
          <label
            className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground"
            title="The probe on the machine. Edit, add or calibrate probes under Tools → Probe library."
          >
            Probe
            <Select
              aria-label="Active probe"
              className="max-w-48"
              value={state.workspace.activeProbeId ?? ''}
              disabled={pending}
              onChange={(e) =>
                void act(() => api.action('select_probe', { id: e.target.value || null }))
              }
            >
              {!state.workspace.activeProbeId && <option value="">— choose —</option>}
              {(state.workspace.probes ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </label>
          <div className="flex items-center justify-end gap-2">
            <label
              className="flex items-center gap-1.5 text-xs text-muted-foreground"
              title="Effective Z offset of the active probe: for a Z touch plate its thickness, measured with calipers. Probe Z lowers the tool until it touches the probe, then sets work Z0 this far below the contact: on the workpiece surface."
            >
              Z offset
              <span className="relative">
                <Input
                  aria-label="Touch plate thickness (mm)"
                  className="w-20 pr-8 text-right font-mono"
                  inputMode="decimal"
                  value={plateValue}
                  onChange={(e) => setPlate(e.target.value)}
                />
                <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px]">
                  mm
                </span>
              </span>
            </label>
            <Button
              size="sm"
              disabled={!available || !(thickness > 0 && thickness <= 50)}
              onClick={() => void referenceZ()}
            >
              Probe Z
            </Button>
          </div>
          <CornerProbe state={state} available={available} />
          <ToolSetter state={state} available={available} />
        </div>
      ) : (
        <div className="space-y-2 pl-6">
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              disabled={!canConfirm}
              checked={confirmed}
              onChange={(e) => setConfirmedPosition(e.target.checked ? position : null)}
            />
            The installed tool tip is at the intended Z zero.
          </label>
          <Button size="sm" disabled={!confirmed} onClick={() => void referenceZ()}>
            Confirm and zero Z
          </Button>
        </div>
      )}
    </li>
  );
}

/** XYZ corner probing (B-03), shown when the active probe can touch X and Y. */
function CornerProbe({ state, available }: { state: ServerState; available: boolean }) {
  const { act } = useStore();
  const [operation, setOperation] = useState<'xyz' | 'xy' | 'rotation'>('xyz');
  const [pending, setPending] = useState(false);
  const probe = state.workspace.probes?.find((p) => p.id === state.workspace.activeProbeId);
  if (!probe || !probe.axes.includes('X') || !probe.axes.includes('Y')) return null;
  const corner = probe.placement.corner;

  async function run() {
    setPending(true);
    try {
      await act(() => api.action('probe_corner', { operation }));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-end gap-2">
        <Select
          aria-label="Corner probe operation"
          value={operation}
          disabled={pending}
          onChange={(e) => setOperation(e.target.value as 'xyz' | 'xy' | 'rotation')}
        >
          <option value="xyz">X, Y and Z</option>
          <option value="xy">X and Y only</option>
          <option value="rotation">Measure rotation</option>
        </Select>
        <Button size="sm" disabled={!available || pending} onClick={() => void run()}>
          Probe corner
        </Button>
      </div>
      <p className="text-right text-[11px] text-muted-foreground">
        Plate on the {corner} stock corner, tool above the middle of the plate. The tool moves
        around the plate: keep clamps clear.
      </p>
    </div>
  );
}

/** Tool length measurement on a fixed tool setter (B-05), shown when the library has one. */
function ToolSetter({ state, available }: { state: ServerState; available: boolean }) {
  const { act } = useStore();
  const [pending, setPending] = useState(false);
  const setters = (state.workspace.probes ?? []).filter(
    (p) => p.placement.mode === 'bed-fixed' && p.axes.includes('Z'),
  );
  const setter = setters[0];
  if (!setter) return null;
  const referenced = state.machine.flags.zReferenced;

  async function run() {
    setPending(true);
    try {
      await act(() => api.action('measure_tool_length', { probeId: setter!.id }));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">{setter.name}</span>
        <Button
          size="sm"
          variant={referenced ? 'ghost' : 'default'}
          disabled={!available || pending || !state.machine.flags.xyHomed}
          onClick={() => void run()}
        >
          Measure tool
        </Button>
      </div>
      <p className="text-right text-[11px] text-muted-foreground">
        {referenced
          ? 'Records the tool setter height for this tool. After a tool change, measuring the new tool restores Z without probing the workpiece.'
          : 'After a tool change: measures the new tool and restores Z (needs a measurement with the previous tool).'}{' '}
        The tool travels at its current height: raise it above clamps and the stock first.
      </p>
    </div>
  );
}

/**
 * The usual X/Y work zero, kept as machine coordinates: after homing, one click sets it again
 * without moving. Only valid while the workpiece lies where it did when the zero was saved.
 */
function SavedZero({ state, idle }: { state: ServerState; idle: boolean }) {
  const { act } = useStore();
  const saved = state.workspace.savedZero ?? null;
  const m = state.machine;
  const homed = m.flags.xyHomed;
  return (
    <li
      className="flex flex-wrap items-center gap-x-2 gap-y-1 pb-1 pl-6 text-xs text-muted-foreground"
      data-testid="saved-zero"
    >
      <span className="font-mono">
        {saved ? `Saved zero: X ${saved.x.toFixed(2)}  Y ${saved.y.toFixed(2)}` : 'No default zero saved'}
      </span>
      <Button
        size="sm"
        variant="outline"
        className="h-6"
        disabled={!idle || !homed || !saved}
        onClick={() => act(() => api.action('restore_work_zero'), 'X/Y work zero restored')}
        title={
          homed
            ? 'Set the saved X/Y zero again without moving. Only right if the workpiece did not move.'
            : 'Home X/Y first'
        }
      >
        Restore saved zero
      </Button>
      <Button
        size="sm"
        className="h-6"
        disabled={!idle || !homed || !saved}
        onClick={() => act(() => restoreAndGo(m.flags.zReferenced), 'Moved to the saved zero')}
        title="Set the saved X/Y zero again and move there, in X and Y only. Raise the tool first: Z is not referenced yet."
      >
        Restore and go
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="h-6"
        disabled={!idle || !homed || !m.flags.workOffsetValid}
        onClick={() => act(() => api.action('save_work_zero', {}), 'Work zero saved as default')}
        title="Keep the current X/Y zero as the default for this machine"
      >
        Save as default
      </Button>
      {saved && (
        <button
          type="button"
          className="underline hover:text-foreground"
          onClick={() => act(() => api.action('save_work_zero', { clear: true }))}
        >
          Forget
        </button>
      )}
    </li>
  );
}
