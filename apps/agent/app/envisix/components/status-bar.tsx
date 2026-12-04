import { APP_NAME } from '@envisix/shared';
import { Plug, PlugZap, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { Badge, Input, Select } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';

const STATE_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'muted' | 'primary'> = {
  IDLE: 'ok',
  RUNNING: 'primary',
  JOGGING: 'primary',
  HOMING: 'primary',
  PROBING: 'primary',
  HOLD: 'warn',
  TOOL_CHANGE: 'warn',
  CONNECTED_UNKNOWN: 'warn',
  CONNECTING: 'muted',
  ALARM: 'danger',
  BLOCKED: 'danger',
  CONNECTION_LOST: 'danger',
  DISCONNECTED: 'muted',
};

const SPEEDS = [
  ['paused', 'Paused'],
  ['realtime', '1×'],
  ['x2', '2×'],
  ['x5', '5×'],
  ['x10', '10×'],
  ['max', 'Max'],
] as const;

export function StatusBar() {
  const { state, connected, act } = useStore();
  const machine = state?.machine;
  const mode = state?.mode;
  const isConnected = machine && !['DISCONNECTED', 'CONNECTION_LOST'].includes(machine.state);

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b bg-panel px-3">
      <span className="font-semibold tracking-tight">{APP_NAME}</span>
      <span
        data-testid="mode-badge"
        className={
          mode === 'hardware'
            ? 'rounded bg-danger/15 px-2 py-0.5 font-mono text-xs font-bold tracking-wider text-danger ring-1 ring-danger/50'
            : mode === 'simulation'
              ? 'rounded bg-sim/15 px-2 py-0.5 font-mono text-xs font-bold tracking-wider text-sim ring-1 ring-sim/40'
              : 'rounded bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground'
        }
      >
        {mode === 'hardware'
          ? state?.live.serialPort === 'emulator'
            ? 'LIVE (EMULATOR)'
            : 'LIVE'
          : (mode?.toUpperCase() ?? 'MODE UNKNOWN')}
      </span>
      <ModeSwitch />

      {mode === 'hardware' && (
        <Button
          size="sm"
          variant={state?.armed ? 'danger' : 'outline'}
          onClick={() => act(() => api.action('arm_hardware', { armed: !state?.armed }))}
          title="Hardware mode requires explicit arming before the machine can be connected or moved"
        >
          <ShieldAlert /> {state?.armed ? 'Armed — disarm' : 'Arm hardware'}
        </Button>
      )}

      <div className="flex items-center gap-2" data-testid="server-status">
        <span className="text-xs text-muted-foreground">Server</span>
        <Badge tone={connected ? 'ok' : 'danger'}>{connected ? 'online' : 'offline'}</Badge>
        <span className="text-xs text-muted-foreground">Machine</span>
        <Badge
          data-testid="machine-state"
          tone={STATE_TONE[machine?.state ?? 'DISCONNECTED'] ?? 'muted'}
        >
          {machine?.state ?? 'DISCONNECTED'}
        </Badge>
        {machine && (
          <Badge data-testid="ready-badge" tone={machine.ready ? 'ok' : 'muted'}>
            {machine.ready ? 'READY' : 'NOT READY'}
          </Badge>
        )}
        {machine?.alarm && (
          <Badge tone="danger">
            ALARM {machine.alarm.code}: {machine.alarm.message}
          </Badge>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {state?.simulation && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Sim speed
            <Select
              data-testid="sim-speed"
              value={state.simulation.speed}
              onChange={(e) => act(() => api.action('set_sim_speed', { speed: e.target.value }))}
            >
              {SPEEDS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </label>
        )}
        {isConnected ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => act(() => api.action('disconnect_machine'))}
          >
            <Plug /> Disconnect
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={() => act(() => api.action('connect_machine'))}
            disabled={!state || (mode === 'hardware' && !state.armed)}
          >
            <PlugZap /> Connect
          </Button>
        )}
      </div>
    </header>
  );
}

interface SerialDiscovery {
  suggested: string | null;
  ports: { path: string; manufacturer?: string; matchesProfile: boolean }[];
}

function ModeSwitch() {
  const { state, connected, act, refresh } = useStore();
  const [open, setOpen] = useState(false);
  const [port, setPort] = useState<string | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<SerialDiscovery | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [pending, setPending] = useState(false);
  if (!state) return null;
  const toLive = state.mode === 'simulation';
  const canSwitch =
    ['DISCONNECTED', 'CONNECTION_LOST'].includes(state.machine.state) &&
    state.execution?.status !== 'running';
  const configured = state.live.serialPort;
  const ports = discovery?.ports ?? [];
  const automatic = ports.find((p) => p.path === configured)?.path ?? discovery?.suggested;
  const selected = ports.some((p) => p.path === choice)
    ? choice
    : choice === 'manual'
      ? choice
      : (automatic ?? (configured ? 'manual' : ''));
  const serialPort = selected === 'manual' ? (port ?? configured ?? '') : (selected ?? '');

  async function discover() {
    setDiscovering(true);
    try {
      const result = await act(() => api.action<SerialDiscovery>('list_serial_ports'));
      setDiscovery(result ?? null);
    } finally {
      setDiscovering(false);
    }
  }

  async function switchMode() {
    setPending(true);
    try {
      const result = await act(() =>
        api.action(
          'set_machine_mode',
          toLive ? { mode: 'hardware', serialPort: serialPort.trim() } : { mode: 'simulation' },
        ),
      );
      if (result) {
        setOpen(false);
        setPort(null);
        setChoice(null);
        await act(refresh);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="relative">
      <Button
        size="sm"
        variant="outline"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!open && toLive && connected && state.live.available && !discovering) void discover();
        }}
      >
        Switch mode
      </Button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-2 w-64 space-y-2 rounded-md border bg-panel p-3 shadow-lg">
          {toLive && (
            <>
              <label className="block space-y-1 text-xs">
                <span>Serial port</span>
                <Select
                  className="w-full"
                  value={selected ?? ''}
                  onChange={(e) => setChoice(e.target.value)}
                >
                  <option value="" disabled>
                    {discovering
                      ? 'Discovering ports…'
                      : ports.length
                        ? 'Choose a port'
                        : 'No ports detected'}
                  </option>
                  {ports.map((p) => (
                    <option key={p.path} value={p.path}>
                      {p.path}
                      {p.path === discovery?.suggested
                        ? ' · Suggested'
                        : p.matchesProfile
                          ? ' · USB match'
                          : p.manufacturer
                            ? ` · ${p.manufacturer}`
                            : ''}
                    </option>
                  ))}
                  <option value="manual">Enter port manually</option>
                </Select>
              </label>
              {selected === 'manual' && (
                <Input
                  aria-label="Manual serial port"
                  value={serialPort}
                  onChange={(e) => setPort(e.target.value)}
                  placeholder="COM3"
                />
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || !state.live.available || discovering || pending}
                onClick={() => void discover()}
              >
                {discovering ? 'Discovering…' : 'Auto discovery'}
              </Button>
            </>
          )}
          {!canSwitch && (
            <p className="text-xs text-muted-foreground">
              Disconnect the controller before switching.
            </p>
          )}
          {canSwitch && toLive && (
            <p className="text-xs text-muted-foreground">
              {state.live.available
                ? 'Live starts disarmed and disconnected.'
                : 'Live mode is unavailable on this server.'}
            </p>
          )}
          <Button
            size="sm"
            variant={toLive ? 'warn' : 'default'}
            disabled={
              !connected ||
              !canSwitch ||
              pending ||
              (toLive && (!state.live.available || !serialPort.trim()))
            }
            onClick={() => void switchMode()}
          >
            {pending ? 'Switching…' : toLive ? 'Switch to live' : 'Switch to simulation'}
          </Button>
        </div>
      )}
    </div>
  );
}
