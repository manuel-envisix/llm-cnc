import { Check, Circle, Loader2, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/envisix/components/ui/button';
import { api } from '@/envisix/lib/api';
import { cn } from '@/envisix/lib/utils';
import { useStore } from '@/envisix/state/store';

interface ProgramStep {
  toolId: string;
  toolName: string;
  diameterMm: number | null;
  jobId: string | null;
  jobName: string | null;
  revisionId: string | null;
  through: boolean;
  status: 'done' | 'running' | 'current' | 'waiting' | 'missing';
}

interface Program {
  artworkId: string;
  name: string;
  startedAt: string | null;
  steps: ProgramStep[];
  next: {
    action:
      | 'create_jobs'
      | 'start_program'
      | 'running'
      | 'not_ready'
      | 'change_tool'
      | 'set_z'
      | 'request_execution'
      | 'approve'
      | 'start'
      | 'done';
    step: number | null;
    toolId?: string;
    jobId?: string;
    revisionId?: string;
    message: string;
  };
}

/**
 * One program with tool changes (Estlcam): the open drawing's jobs per tool in a row, with the
 * guided change between them (ADR-0005). The card shows the steps and the one thing to do now;
 * each button is an existing action, so the chat can do the same (get_program).
 */
export function ProgramPanel() {
  const { artwork, jobs, approvals, state, act, selectJob } = useStore();
  const navigate = useNavigate();
  const [program, setProgram] = useState<Program | null>(null);
  const [busy, setBusy] = useState(false);
  const [spindleOff, setSpindleOff] = useState(false);
  const m = state?.machine;
  const installed = state?.workspace.installedTool?.id ?? null;
  const running = state?.execution?.status === 'running' ? state.execution.jobId : null;

  useEffect(() => {
    let live = true;
    // Without an id the server takes the drawing opened last.
    void api
      .action<Program>('get_program', artwork.id ? { artworkId: artwork.id } : {})
      .then((p) => live && setProgram(p))
      .catch(() => live && setProgram(null));
    return () => {
      live = false;
    };
  }, [
    artwork.id,
    artwork.revision,
    jobs,
    approvals,
    installed,
    running,
    m?.state,
    m?.ready,
    m?.flags.zReferenced,
  ]);
  // The spindle check belongs to one change.
  useEffect(() => setSpindleOff(false), [program?.next.step, program?.next.action]);
  // The job of the current step is the one the panel below shows.
  const currentJob = program?.next.jobId ?? null;
  useEffect(() => {
    if (currentJob) selectJob(currentJob);
  }, [currentJob, selectJob]);

  if (!program || program.steps.length < 2) return null;
  const { next } = program;
  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    await act(fn, success);
    setBusy(false);
  };
  const step = next.step !== null ? program.steps[next.step] : undefined;

  return (
    <section
      aria-label="Program"
      data-testid="program-panel"
      className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-2"
    >
      <h3 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
        Program: {program.name}
      </h3>
      <ol className="space-y-1 text-xs">
        {program.steps.map((s, i) => (
          <li
            key={s.toolId}
            className={cn(
              'flex items-center gap-2 rounded px-1.5 py-1',
              s.status === 'current' || s.status === 'running' ? 'bg-panel font-medium' : '',
            )}
            data-status={s.status}
          >
            {s.status === 'done' ? (
              <Check className="size-3.5 text-teal-ink" aria-label="done" />
            ) : s.status === 'running' ? (
              <Loader2 className="size-3.5 animate-spin" aria-label="running" />
            ) : (
              <Circle className="size-3.5 text-muted-foreground" aria-hidden />
            )}
            <span className="w-4 text-muted-foreground">{i + 1}</span>
            <span className="flex-1 truncate">
              {s.toolName}
              {s.through ? ', cuts through' : ''}
            </span>
            {i > 0 && (
              <span className="text-[10px] text-muted-foreground" title="Tool change before this step">
                <Wrench className="inline size-3" /> change
              </span>
            )}
          </li>
        ))}
      </ol>
      <p className="text-xs" data-testid="program-next">
        {next.message}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {next.action === 'create_jobs' && (
          <Button size="sm" variant="outline" onClick={() => navigate('/cam')}>
            Open CAM
          </Button>
        )}
        {(next.action === 'start_program' || next.action === 'done') && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(
                () => api.action('start_program', { artworkId: program.artworkId }),
                'Program started',
              )
            }
          >
            {next.action === 'done' ? 'Run again' : 'Start program'}
          </Button>
        )}
        {next.action === 'change_tool' && step && (
          <>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={spindleOff}
                onChange={(e) => setSpindleOff(e.target.checked)}
              />
              Spindle switched off by hand and stands still
            </label>
            <Button
              size="sm"
              disabled={busy || !spindleOff}
              title="Records the tool you put in. The Z zero and the approvals of the old tool become invalid."
              onClick={() =>
                void run(
                  () => api.action('install_tool', { toolId: step.toolId }),
                  `${step.toolName} recorded`,
                )
              }
            >
              {step.toolName} is installed
            </Button>
          </>
        )}
        {next.action === 'set_z' && (
          <>
            <Button
              size="sm"
              disabled={busy}
              title="Put the touch plate under the tool first. Moves the machine."
              onClick={() => void run(() => api.action('probe_z', {}), 'Z set')}
            >
              Probe Z
            </Button>
            <Button size="sm" variant="outline" onClick={() => navigate('/prepare')}>
              Touch off on paper
            </Button>
          </>
        )}
        {next.action === 'request_execution' && next.revisionId && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(
                () => api.action('request_job_execution', { revisionId: next.revisionId! }),
                'Execution requested',
              )
            }
          >
            Request step {next.step! + 1}
          </Button>
        )}
      </div>
    </section>
  );
}
