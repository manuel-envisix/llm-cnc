import { Panel } from '@/envisix/components/panel';
import { useStore } from '@/envisix/state/store';

/** Live numbers of the running job: position, feed and spindle as the controller reports them. */
export function OperateSummary() {
  const { state, jobs } = useStore();
  const m = state?.machine;
  const status = m?.status;
  const exec = state?.execution;
  const jobName = exec ? jobs.find((j) => j.id === exec.jobId)?.name : undefined;
  const rows: [string, string, string][] = status
    ? [
        ['X', status.mpos.x.toFixed(3), 'text-axis-x'],
        ['Y', status.mpos.y.toFixed(3), 'text-axis-y'],
        ['Z', status.mpos.z.toFixed(3), 'text-axis-z'],
      ]
    : [];
  return (
    <Panel title="Job" className="h-full">
      <p className="mb-3 text-base font-semibold">{jobName ?? 'No job running'}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-sm">
        {rows.map(([axis, value, tone]) => (
          <div key={axis} className="contents">
            <dt className={tone}>{axis}</dt>
            <dd data-testid={`operate-${axis.toLowerCase()}`}>{value} mm</dd>
          </div>
        ))}
        <dt className="text-muted-text">Feed</dt>
        <dd>{status ? `${Math.round(status.feedRate)} mm/min` : 'n/a'}</dd>
        <dt className="text-muted-text">Spindle</dt>
        <dd>{status ? `${Math.round(status.spindleSpeed)} rpm` : 'n/a'}</dd>
        <dt className="text-muted-text">Lines</dt>
        <dd>{exec ? `${exec.completedLines}/${exec.totalLines}` : 'n/a'}</dd>
      </dl>
      <p className="mt-4 text-xs text-muted-text" data-testid="operate-lock-note">
        {exec?.status === "running"
          ? "Jogging is locked while a job runs. Use Feed hold or Software stop below."
          : "Jogging is on the Manual control page."}
      </p>
    </Panel>
  );
}
