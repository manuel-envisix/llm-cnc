import { Button } from '@/envisix/components/ui/button';
import { Badge, Select } from '@/envisix/components/ui/input';
import { SPEEDS } from '@/envisix/components/status-bar';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';

/** Simulation-only controls: stock reset, failure injection, warnings. */
export function SimPanel() {
  const { state, act } = useStore();
  const sim = state?.simulation;
  if (!sim)
    return (
      <p className="p-3 text-sm text-muted-foreground">
        Simulation controls are only available in simulation mode.
      </p>
    );
  const inject = (body: unknown, label: string) =>
    act(() => api.action('inject_sim_failure', body as object), label);
  return (
    <div className="space-y-3 p-3 text-sm">
      <label className="flex items-center gap-2 text-xs text-muted-text">
        Sim speed
        <Select
          data-testid="sim-speed"
          value={sim.speed}
          onChange={(e) => act(() => api.action('set_sim_speed', { speed: e.target.value }))}
        >
          {SPEEDS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </label>
      <div className="grid grid-cols-2 gap-1 font-mono text-xs">
        <span className="text-muted-foreground">Virtual time</span>
        <span>{(sim.virtualTimeMs / 1000).toFixed(1)} s</span>
        <span className="text-muted-foreground">Stock</span>
        <span>
          {sim.stock ? `${sim.stock.size.x} × ${sim.stock.size.y} × ${sim.stock.size.z} mm` : '—'}
        </span>
        <span className="text-muted-foreground">Virtual touch plate</span>
        <span>{sim.touchPlate ? `${sim.touchPlate.thicknessMm} mm` : 'none'}</span>
        <span className="text-muted-foreground">Physical tip</span>
        <span>
          {sim.physicalTip.x.toFixed(1)}, {sim.physicalTip.y.toFixed(1)},{' '}
          {sim.physicalTip.z.toFixed(1)}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => act(() => api.action('reset_sim_stock'), 'Stock reset')}
        >
          Reset stock
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => act(() => api.action('sim_step', {}))}
          disabled={sim.speed !== 'paused'}
          title="Single step (paused mode)"
        >
          Step
        </Button>
      </div>
      <section className="space-y-1">
        <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
          Failure injection
        </h3>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="danger"
            onClick={() => inject({ kind: 'limit-switch', axis: 'X' }, 'X limit triggered')}
          >
            X limit switch
          </Button>
          <Button
            size="sm"
            variant="danger"
            onClick={() => inject({ kind: 'connection-loss' }, 'USB disconnected')}
          >
            Connection loss
          </Button>
          <Button
            size="sm"
            variant="warn"
            onClick={() =>
              inject({ kind: 'stall-status', stalled: true }, 'Status reports stalled')
            }
          >
            Stall status
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => inject({ kind: 'stall-status', stalled: false }, 'Status resumed')}
          >
            Resume status
          </Button>
          <Button
            size="sm"
            variant="warn"
            onClick={() => inject({ kind: 'probe-miss', enabled: true }, 'Probe will miss')}
          >
            Probe miss
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => inject({ kind: 'probe-miss', enabled: false }, 'Probe normal')}
          >
            Probe normal
          </Button>
        </div>
      </section>
      <section className="space-y-1">
        <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
          Simulation warnings
        </h3>
        {sim.warnings.length === 0 ? (
          <p className="text-xs text-muted-foreground">None.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {sim.warnings.slice(-10).map((w, i) => (
              <li key={i} className="flex gap-2">
                <Badge tone="warn">{w.kind}</Badge>
                {w.message}
                {w.line ? ` (line ${w.line})` : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
