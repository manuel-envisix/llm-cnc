import { APP_NAME } from '@envisix/shared';
import { Plug, PlugZap, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Select } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useStore } from '@/state/store';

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
        {mode ? mode.toUpperCase() : 'MODE UNKNOWN'}
      </span>

      {mode === 'hardware' && (
        <Button
          size="sm"
          variant={state?.armed ? 'danger' : 'outline'}
          onClick={() => act(() => api.post('/api/machine/arm', { armed: !state?.armed }))}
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
              onChange={(e) => act(() => api.post('/api/sim/speed', { speed: e.target.value }))}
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
            onClick={() => act(() => api.post('/api/machine/disconnect'))}
          >
            <Plug /> Disconnect
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={() => act(() => api.post('/api/machine/connect'))}
            disabled={!state}
          >
            <PlugZap /> Connect
          </Button>
        )}
      </div>
    </header>
  );
}
