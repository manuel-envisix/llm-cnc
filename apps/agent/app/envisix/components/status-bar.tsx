import { APP_NAME } from '@envisix/shared';
import { AgentToggleButton } from '@agent-native/toolkit/app/chat';
import {
  ChevronDown,
  MessageSquare,
  Plug,
  PlugZap,
  Settings,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { WORKSPACE_PAGES } from '@/envisix/shell/workspace-paths';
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

export const SPEEDS = [
  ['paused', 'Paused'],
  ['realtime', '1×'],
  ['x2', '2×'],
  ['x5', '5×'],
  ['x10', '10×'],
  ['max', 'Max'],
] as const;

/** Header of the workspace: logo, five pages, state chips, machine menu, console, settings. */
export function StatusBar({
  onToggleDrawer,
  drawerOpen,
}: {
  onToggleDrawer(): void;
  drawerOpen: boolean;
}) {
  const { state, connected, approvals, jobs } = useStore();
  const machine = state?.machine;
  const pending = approvals.filter((a) => a.status === 'pending' || a.status === 'approved').length;
  const location = useLocation();
  void jobs;

  return (
    <header className="flex h-[52px] shrink-0 items-center gap-4 border-b bg-panel px-3">
      <span className="flex items-center gap-2 font-semibold tracking-tight">
        <span aria-hidden className="size-6 rounded-md bg-teal" />
        {APP_NAME}
      </span>
      <nav aria-label="Pages" className="flex items-center gap-1">
        {WORKSPACE_PAGES.map((p) => {
          const active = location.pathname.startsWith(p.path);
          return (
            <Link
              key={p.path}
              to={p.path}
              aria-current={active ? 'page' : undefined}
              className={`flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium ${
                active ? 'bg-mint text-teal-ink' : 'text-muted-text hover:bg-sunken'
              }`}
            >
              {p.label}
              {p.page === 'jobs' && pending > 0 && (
                <span
                  data-testid="approval-badge"
                  className="rounded-full bg-hold px-1.5 text-[11px] font-semibold text-ink"
                >
                  {pending}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="ml-auto flex items-center gap-2" data-testid="server-status">
        <span className="sr-only">Server {connected ? 'online' : 'offline'}</span>
        {!connected && <Badge tone="danger">server offline</Badge>}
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
        <MachineMenu />
        <Button
          size="icon"
          variant={drawerOpen ? 'secondary' : 'ghost'}
          aria-label="Console and simulation"
          aria-pressed={drawerOpen}
          title="Console and simulation"
          onClick={onToggleDrawer}
        >
          <Terminal />
        </Button>
        {/* Opens and closes the agent chat; without it a closed chat could not be reopened. */}
        <AgentToggleButton
          showWhenOpen
          className="size-9"
          icon={<MessageSquare className="size-4" aria-hidden />}
        />
        <Link
          to="/settings"
          aria-label="Settings"
          title="Settings"
          className="flex size-10 items-center justify-center rounded-md hover:bg-sunken"
        >
          <Settings className="size-4" />
        </Link>
      </div>
    </header>
  );
}

interface SerialDiscovery {
  suggested: string | null;
  ports: { path: string; manufacturer?: string; matchesProfile: boolean }[];
}

function MachineMenu() {
  const { state, connected, act, refresh } = useStore();
  const [open, setOpen] = useState(false);
  const [port, setPort] = useState<string | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<SerialDiscovery | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [pending, setPending] = useState(false);
  if (!state) return null;
  const toLive = state.mode === 'simulation';
  const isConnected = !['DISCONNECTED', 'CONNECTION_LOST'].includes(state.machine.state);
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
      <button
        type="button"
        data-testid="mode-badge"
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`flex h-9 items-center gap-1.5 rounded-full px-3 font-mono text-xs font-bold tracking-wider ring-1 ${
          state.mode === 'hardware'
            ? 'bg-danger/15 text-danger ring-danger/50'
            : 'bg-mint text-teal-ink ring-teal-ink/40'
        }`}
        onClick={() => {
          setOpen(!open);
          if (!open && toLive && connected && state.live.available && !discovering) void discover();
        }}
      >
        {state.mode === 'hardware'
          ? state.live.serialPort === 'emulator'
            ? 'LIVE (EMULATOR)'
            : 'LIVE'
          : 'SIMULATION'}
        <ChevronDown className="size-3.5" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Machine"
          className="absolute right-0 top-full z-30 mt-2 w-72 space-y-2 rounded-xl border bg-panel p-3 shadow-lg"
        >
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
          {state.mode === 'hardware' && (
            <Button
              size="sm"
              variant={state.armed ? 'danger' : 'outline'}
              onClick={() => act(() => api.action('arm_hardware', { armed: !state.armed }))}
              title="Hardware mode requires explicit arming before the machine can be connected or moved"
            >
              <ShieldAlert /> {state.armed ? 'Armed, disarm' : 'Arm hardware'}
            </Button>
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
              disabled={state.mode === 'hardware' && !state.armed}
            >
              <PlugZap /> Connect
            </Button>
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
