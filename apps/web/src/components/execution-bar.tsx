import { Hand, OctagonX, Pause, Play, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useStore } from '@/state/store';

/** Execution controls. Software stop ≠ feed hold ≠ physical emergency stop (docs/safety.md §6). */
export function ExecutionBar() {
  const { state, act, jobs } = useStore();
  const m = state?.machine;
  const exec = state?.execution;
  const program = m?.program;
  const running = m?.state === 'RUNNING';
  const held = m?.state === 'HOLD';
  const pct = program
    ? Math.round((program.completedLines / Math.max(1, program.totalLines)) * 100)
    : exec?.status === 'completed'
      ? 100
      : 0;
  const jobName = exec ? jobs.find((j) => j.id === exec.jobId)?.name : undefined;
  const connected = m && !['DISCONNECTED', 'CONNECTION_LOST', 'CONNECTING'].includes(m.state);

  return (
    <section
      aria-label="Execution"
      className="flex flex-wrap items-center gap-2 rounded-md border bg-panel px-3 py-2"
    >
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-semibold" title={jobName ?? undefined}>
            {jobName ?? 'No job running'}
          </span>
          <span data-testid="execution-status" className="shrink-0 font-mono text-muted-foreground">
            {exec
              ? `${exec.status} · ${program?.completedLines ?? exec.completedLines}/${exec.totalLines} lines`
              : '—'}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded bg-muted">
          <div
            className="h-full bg-primary transition-[width]"
            style={{ width: `${pct}%` }}
            data-testid="execution-progress"
          />
        </div>
        {/* Reserved line: an error appearing does not grow the bar and shrink the 3D view. */}
        <span className="h-4 truncate text-xs text-danger" title={exec?.error ?? undefined}>
          {exec?.error ?? ''}
        </span>
      </div>
      <Button
        variant="warn"
        disabled={
          !running && m?.state !== 'JOGGING' && m?.state !== 'HOMING' && m?.state !== 'PROBING'
        }
        onClick={() => act(() => api.action('feed_hold'))}
        title="GRBL feed hold (!): decelerates and keeps position; resumable. Does not stop the manual spindle."
      >
        <Pause /> Feed hold
      </Button>
      <Button
        variant="secondary"
        disabled={!held}
        onClick={() => act(() => api.action('resume'))}
        title="Cycle start (~)"
      >
        <Play /> Resume
      </Button>
      <Button
        variant="danger"
        disabled={!running && !held && m?.state !== 'JOGGING'}
        onClick={() => act(() => api.action('software_stop'))}
        title="Feed hold, then soft reset. Ends the job; position must be re-referenced. NOT an emergency stop."
      >
        <OctagonX /> Software stop
      </Button>
      <Button
        variant="outline"
        disabled={!connected}
        onClick={() => act(() => api.action('soft_reset'))}
        title="GRBL soft reset (Ctrl-X)"
      >
        <RotateCcw /> Reset
      </Button>
      <FeedOverride
        current={m?.status?.overrides.feed ?? 100}
        disabled={!connected}
        onChange={(p) => act(() => api.action('set_feed_override', { percent: p }))}
      />
      <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <Hand className="size-3.5" /> Physical E-stop is hardware only — its behaviour on this
        machine is not yet verified.
      </span>
    </section>
  );
}

function FeedOverride({
  current,
  disabled,
  onChange,
}: {
  current: number;
  disabled: boolean;
  onChange: (p: number) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      Feed
      <input
        type="range"
        min={10}
        max={200}
        step={10}
        value={current}
        disabled={disabled}
        aria-label="Feed override"
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-24 accent-[var(--primary)]"
      />
      <span className="w-10 font-mono">{current}%</span>
    </label>
  );
}
