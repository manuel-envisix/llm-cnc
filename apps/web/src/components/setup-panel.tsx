import { Check, Circle } from 'lucide-react';
import { useState } from 'react';
import { Panel } from '@/components/panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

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

/** Guided machine preparation: connect → home → position → zero X/Y → probe Z. */
export function SetupPanel() {
  const { state, act } = useStore();
  const [plate, setPlate] = useState<string>('');
  const m = state?.machine;
  if (!state || !m) return <Panel title="Setup">Loading…</Panel>;
  const connected = !['DISCONNECTED', 'CONNECTION_LOST', 'CONNECTING'].includes(m.state);
  const idle = m.state === 'IDLE';
  const plateValue = plate || String(state.workspace.touchPlateThicknessMm ?? '');

  return (
    <Panel
      title="Setup"
      actions={
        <span
          data-testid="setup-ready"
          className={cn('text-xs font-semibold', m.ready ? 'text-ok' : 'text-muted-foreground')}
        >
          {m.ready ? 'READY' : 'not ready'}
        </span>
      }
    >
      <ol className="space-y-0.5">
        <Step done={connected} label="Connect controller">
          {!connected && (
            <Button size="sm" onClick={() => act(() => api.post('/api/machine/connect'))}>
              Connect
            </Button>
          )}
        </Step>
        <Step done={m.flags.xyHomed} label="Home X/Y (front right)">
          <Button
            size="sm"
            variant={m.flags.xyHomed ? 'outline' : 'default'}
            disabled={!connected || !['IDLE', 'ALARM', 'CONNECTED_UNKNOWN'].includes(m.state)}
            onClick={() => act(() => api.post('/api/machine/home'))}
          >
            Home
          </Button>
        </Step>
        {m.state === 'ALARM' && (
          <li className="py-1 pl-6">
            <Button
              size="sm"
              variant="warn"
              onClick={() => act(() => api.post('/api/machine/unlock'))}
              title="$X — clears the alarm without homing; position stays unknown"
            >
              Unlock ($X)
            </Button>
          </li>
        )}
        {state.simulation && (
          <Step done={false} label="Move to stock front-left corner">
            <Button
              size="sm"
              variant="secondary"
              disabled={!idle || !m.flags.xyHomed}
              onClick={() => act(() => api.post('/api/sim/goto-stock-corner'))}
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
            onClick={() => act(() => api.post('/api/machine/zero', { axes: ['X', 'Y'] }))}
          >
            Zero X/Y
          </Button>
        </Step>
        <Step done={m.flags.zReferenced} label="Probe Z with touch plate">
          <Input
            aria-label="Touch plate thickness (mm)"
            className="h-8 w-16 text-right font-mono"
            value={plateValue}
            onChange={(e) => setPlate(e.target.value)}
            placeholder="mm"
          />
          <Button
            size="sm"
            variant={m.flags.zReferenced ? 'outline' : 'default'}
            disabled={!idle || !(Number(plateValue) > 0)}
            onClick={() =>
              act(() =>
                api.post('/api/machine/probe-z', { touchPlateThicknessMm: Number(plateValue) }),
              )
            }
          >
            Probe Z
          </Button>
        </Step>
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
