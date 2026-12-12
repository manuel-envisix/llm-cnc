import {
  Archive,
  CheckCircle2,
  Download,
  FileUp,
  Play,
  ShieldCheck,
  SquareDashed,
  XCircle,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { Badge } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import type { Approval, Diagnostic, JobSummary } from '@/envisix/lib/types';
import { cn } from '@/envisix/lib/utils';
import { useStore } from '@/envisix/state/store';
import { ProgramPanel } from '@/envisix/components/program-panel';

const SEVERITY_TONE = { error: 'danger', warning: 'warn', info: 'muted' } as const;

export function JobsPanel() {
  const { jobs, approvals, selectedJobId, selectJob, preview, act, state } = useStore();
  const file = useRef<HTMLInputElement>(null);
  const selected = jobs.find((j) => j.id === selectedJobId) ?? null;
  const open = approvals.filter((a) => a.status === 'pending' || a.status === 'approved');

  const importFile = async (f: File) => {
    const text = await f.text();
    if (f.name.toLowerCase().endsWith('.json')) {
      // Job bundle (B-09): every revision with its context; the server checks the G-code hashes.
      await act(async () => {
        let bundle: unknown;
        try {
          bundle = JSON.parse(text);
        } catch {
          throw new Error(`${f.name} is not a job bundle (invalid JSON)`);
        }
        return api.action('import_job_bundle', { bundle });
      }, `Imported ${f.name}`);
      return;
    }
    await act(
      () => api.action('import_gcode', { name: f.name.replace(/\.[^.]+$/, ''), gcode: text }),
      `Imported ${f.name}`,
    );
  };

  const exportBundle = async (jobId: string, name: string) => {
    const bundle = await act(() => api.action('export_job_bundle', { jobId }));
    if (!bundle) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.replace(/[^\w.-]+/g, '_') || 'job'}.envisix-job.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-h-full flex-col gap-3 p-3 text-sm *:shrink-0">
      <ProgramPanel />
      {open.length > 0 && (
        <section aria-label="Approvals" className="space-y-2">
          <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
            Execution approvals
          </h3>
          {open.map((a) => (
            <ApprovalCard
              key={a.id}
              approval={a}
              manualSpindle={state?.profile.spindle.control === 'manual'}
            />
          ))}
        </section>
      )}

      <section aria-label="Job list" className="space-y-1">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
            Jobs
          </h3>
          <input
            ref={file}
            type="file"
            accept=".nc,.gcode,.ngc,.tap,.txt,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importFile(f);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            title="G-code (.nc, .gcode, …) or an Envisix job bundle (.json)"
            onClick={() => file.current?.click()}
          >
            <FileUp /> Import
          </Button>
        </div>
        {jobs.length === 0 && (
          <p className="text-muted-foreground">
            No jobs yet. Ask the assistant, or import G-code or a job bundle.
          </p>
        )}
        <ul className="max-h-48 space-y-1 overflow-auto">
          {jobs.map((j) => (
            <li key={j.id}>
              <button
                type="button"
                onClick={() => selectJob(j.id)}
                className={cn(
                  'flex w-full items-center gap-2 rounded border px-2 py-1.5 text-left hover:bg-muted',
                  j.id === selectedJobId && 'border-primary bg-primary/10',
                )}
              >
                <span className="flex-1 truncate font-medium">{j.name}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  rev {j.currentRevision?.revision}
                </span>
                {j.lastValidation && (
                  <Badge tone={j.lastValidation.ok ? 'ok' : 'danger'}>
                    {j.lastValidation.ok ? 'valid' : `${j.lastValidation.errors} err`}
                  </Badge>
                )}
                {j.lastExecution && (
                  <Badge
                    tone={
                      j.lastExecution.status === 'completed'
                        ? 'ok'
                        : j.lastExecution.status === 'running'
                          ? 'primary'
                          : 'warn'
                    }
                  >
                    {j.lastExecution.status}
                  </Badge>
                )}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {selected && selected.currentRevision && (
        <section aria-label="Job details" className="space-y-2 border-t pt-3">
          <JobStepper job={selected} approvals={approvals} />
          <div className="flex items-center gap-2">
            <h3 className="flex-1 truncate font-semibold" title={selected.name}>
              {selected.name}
            </h3>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Export job bundle"
              title="Export job bundle: every revision with G-code, spec, tool, probe, workpiece, validations and runs (.json)"
              onClick={() => void exportBundle(selected.id, selected.name)}
            >
              <Download />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Archive job"
              title="Archive: remove from the list (history and audit log are kept)"
              disabled={
                state?.execution?.status === 'running' && state.execution.jobId === selected.id
              }
              onClick={() => {
                if (!window.confirm(`Archive "${selected.name}"? It leaves the job list.`)) return;
                void act(
                  () => api.action('archive_job', { jobId: selected.id }),
                  `Archived ${selected.name}`,
                ).then((r) => r && selectJob(null));
              }}
            >
              <Archive />
            </Button>
            <ResumeButton
              key={selected.id}
              jobId={selected.id}
              onCreated={(id) => selectJob(id)}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                act(
                  () =>
                    api.action('validate_job', { revisionId: selected.currentRevision?.id ?? '' }),
                  'Validated',
                )
              }
            >
              Validate
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!state?.machine.ready || state.machine.state !== 'IDLE'}
              title={
                state?.machine.ready
                  ? 'Frame check: drive once around the area this job cuts, at safe height, to see that it fits on the workpiece and misses the clamps. Moves the machine.'
                  : 'Set up the machine first (READY)'
              }
              onClick={() =>
                act(
                  () =>
                    api.action('trace_job_outline', {
                      revisionId: selected.currentRevision?.id ?? '',
                    }),
                  'Outline traced',
                )
              }
            >
              <SquareDashed /> Outline
            </Button>
            <Button
              size="sm"
              onClick={() =>
                act(
                  () =>
                    api.action('request_job_execution', {
                      revisionId: selected.currentRevision?.id ?? '',
                    }),
                  'Execution requested',
                )
              }
            >
              Request execution
            </Button>
          </div>
          {preview && preview.jobId === selected.id && (
            <>
              <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                <Stat label="Lines" value={preview.report.stats.lines} />
                <Stat
                  label="Cut length"
                  value={`${Math.round(preview.report.stats.feedLengthMm)} mm`}
                />
                <Stat
                  label="Est. time"
                  value={`${Math.max(1, Math.round(preview.report.stats.estimatedSeconds / 60))} min`}
                />
                {preview.report.cutBounds && (
                  <>
                    <Stat
                      label="X"
                      value={`${preview.report.cutBounds.min.x.toFixed(1)}…${preview.report.cutBounds.max.x.toFixed(1)}`}
                    />
                    <Stat
                      label="Y"
                      value={`${preview.report.cutBounds.min.y.toFixed(1)}…${preview.report.cutBounds.max.y.toFixed(1)}`}
                    />
                    <Stat label="Z min" value={preview.report.cutBounds.min.z.toFixed(2)} />
                  </>
                )}
              </div>
              <Diagnostics items={preview.report.diagnostics} />
            </>
          )}
        </section>
      )}
    </div>
  );
}

interface ResumePoint {
  line: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Resume after a broken tool (Estlcam): pick where a cut begins and make a new job from there.
 * The new job is validated and needs its own approval.
 */
function ResumeButton({ jobId, onCreated }: { jobId: string; onCreated(id: string): void }) {
  const { act } = useStore();
  const [points, setPoints] = useState<ResumePoint[] | null>(null);
  const [line, setLine] = useState('');
  if (!points) {
    return (
      <Button
        size="sm"
        variant="outline"
        title="Resume from a later cut, e.g. after a broken tool: makes a new job that starts there"
        onClick={async () => {
          const r = await act(() =>
            api.action<{ points: ResumePoint[] }>('list_resume_points', { jobId }),
          );
          if (r) setPoints(r.points);
        }}
      >
        Resume from…
      </Button>
    );
  }
  return (
    <span className="flex items-center gap-1">
      <select
        aria-label="Resume from line"
        className="h-8 rounded border px-1 text-xs"
        value={line}
        onChange={(e) => setLine(e.target.value)}
      >
        <option value="">Line…</option>
        {points.map((p) => (
          <option key={p.line} value={p.line}>
            {`Line ${p.line}: X${p.x.toFixed(1)} Y${p.y.toFixed(1)} Z${p.z.toFixed(2)}`}
          </option>
        ))}
      </select>
      <Button
        size="sm"
        disabled={!line}
        onClick={async () => {
          const r = await act(
            () =>
              api.action<{ job: { id: string } }>('create_resume_job', {
                jobId,
                fromLine: Number(line),
              }),
            `Resume job from line ${line} created`,
          );
          if (r) {
            setPoints(null);
            onCreated(r.job.id);
          }
        }}
      >
        Create
      </Button>
    </span>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded border px-2 py-1">
      <div className="text-[10px] text-muted-foreground uppercase">{label}</div>
      <div>{value}</div>
    </div>
  );
}

export function Diagnostics({ items }: { items: Diagnostic[] }) {
  if (items.length === 0) return <p className="text-xs text-ok">No findings.</p>;
  return (
    <ul className="space-y-1" data-testid="diagnostics">
      {items.map((d, i) => (
        <li key={`${d.code}-${i}`} className="flex gap-2 text-xs">
          <Badge tone={SEVERITY_TONE[d.severity]} className="shrink-0">
            {d.severity}
          </Badge>
          <span>
            {d.message}
            {d.line ? <span className="text-muted-foreground"> (line {d.line})</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ApprovalCard({ approval, manualSpindle }: { approval: Approval; manualSpindle: boolean }) {
  const { act, state } = useStore();
  const [spindle, setSpindle] = useState(false);
  const [clear, setClear] = useState(false);
  const ready = state?.machine.ready ?? false;
  const approved = approval.status === 'approved';
  return (
    <div
      data-testid="approval-card"
      className={cn(
        'space-y-2 rounded border p-2',
        approved ? 'border-ok/50 bg-ok/5' : 'border-warn/50 bg-warn/5',
      )}
    >
      <div className="flex items-center gap-2">
        <ShieldCheck className={cn('size-4', approved ? 'text-ok' : 'text-warn')} />
        <span className="flex-1 font-medium">
          {approval.jobName}{' '}
          <span className="font-mono text-[11px] text-muted-foreground">
            rev {approval.revision}
          </span>
        </span>
        <Badge tone={approved ? 'ok' : 'warn'}>{approval.status}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Requested by{' '}
        {approval.requestedBy.kind === 'ai'
          ? 'the AI assistant'
          : approval.requestedBy.kind === 'mcp'
            ? 'an MCP client'
            : 'you'}
        .{approval.warnings.length > 0 && ` Warnings: ${approval.warnings.join('; ')}`}
      </p>
      {!approved ? (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={!ready}
            title={
              ready ? 'Binds the approval to the current setup' : 'Machine must be READY to approve'
            }
            onClick={() =>
              act(() => api.action('approve_job', { approvalId: approval.id }), 'Approved')
            }
          >
            <CheckCircle2 /> Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              act(() =>
                api.action('reject_job', {
                  approvalId: approval.id,
                  reason: 'Rejected by operator',
                }),
              )
            }
          >
            <XCircle /> Reject
          </Button>
          {!ready && (
            <span className="self-center text-[11px] text-muted-foreground">
              Complete setup first.
            </span>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          {manualSpindle && (
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={spindle}
                onChange={(e) => setSpindle(e.target.checked)}
              />{' '}
              Spindle switched on manually (M3 has no effect)
            </label>
          )}
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} />{' '}
            Work area clear, workpiece clamped
          </label>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!clear || (manualSpindle && !spindle) || !ready}
              onClick={() =>
                act(
                  () =>
                    api.action('start_job', {
                      approvalId: approval.id,
                      areaClear: clear,
                      spindleConfirmed: spindle || !manualSpindle,
                    }),
                  'Job started',
                )
              }
            >
              <Play /> Start job
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                act(() =>
                  api.action('reject_job', {
                    approvalId: approval.id,
                    reason: 'Withdrawn by operator',
                  }),
                )
              }
            >
              Withdraw
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Where the selected job stands: validated, requested, approved, run. Display only. */
function JobStepper({ job, approvals }: { job: JobSummary; approvals: Approval[] }) {
  const revisionId = job.currentRevision?.id;
  const forRevision = approvals.filter((a) => a.revisionId === revisionId);
  const requested = forRevision.length > 0;
  const approved = forRevision.some((a) => a.status === 'approved' || a.status === 'consumed');
  const run = job.lastExecution?.status;
  const steps: { label: string; done: boolean }[] = [
    { label: 'Validated', done: job.lastValidation?.ok === true },
    { label: 'Requested', done: requested || run !== undefined },
    { label: 'Approved', done: approved || run !== undefined },
    { label: run === 'running' ? 'Running' : 'Run', done: run === 'completed' },
  ];
  const current = steps.findIndex((s) => !s.done);
  return (
    <ol aria-label="Job progress" className="flex items-center gap-1 text-xs" data-testid="job-stepper">
      {steps.map((step, i) => (
        <li
          key={step.label}
          aria-current={i === current ? 'step' : undefined}
          className={cn(
            'flex items-center gap-1 rounded-full px-2 py-0.5',
            step.done
              ? 'bg-mint text-teal-ink'
              : i === current
                ? 'border border-teal-ink text-teal-ink'
                : 'text-muted-text',
          )}
        >
          {step.done ? <CheckCircle2 className="size-3.5" /> : <span className="font-mono">{i + 1}</span>}
          {step.label}
        </li>
      ))}
    </ol>
  );
}
