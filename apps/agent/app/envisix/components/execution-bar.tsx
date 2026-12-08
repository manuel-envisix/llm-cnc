import { feedOverrideWarning } from '@envisix/shared';
import { Hand, Minus, OctagonX, Pause, Play, Plus, RotateCcw, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';

/** m:ss or h:mm:ss. */
function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Wall-clock time, ticking every second while `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

type Pending = 'hold' | 'resume' | 'stop';
const PENDING_LABEL: Record<Pending, string> = {
  hold: 'Holding…',
  resume: 'Resuming…',
  stop: 'Stopping…',
};
/** How long a click may wait for the machine to report the new state. */
const ANSWER_TIMEOUT_MS = 3000;

/** What the machine is doing, in the operator's words. GRBL Hold:1 = still decelerating. */
function stateLabel(state: string | undefined, subState: number | undefined): string {
  switch (state) {
    case 'RUNNING':
      return 'Running';
    case 'HOLD':
      return subState === 1 ? 'Decelerating' : 'Held';
    case 'JOGGING':
      return 'Jogging';
    case 'IDLE':
      return 'Idle';
    case 'ALARM':
      return 'Alarm';
    case undefined:
      return '—';
    default:
      return state.replace(/_/g, ' ').toLowerCase();
  }
}

/** Execution controls. Software stop ≠ feed hold ≠ physical emergency stop (docs/safety.md §6). */
export function ExecutionBar() {
  const { state, act, jobs, notify } = useStore();
  const m = state?.machine;
  const exec = state?.execution;
  const program = m?.program;
  const held = m?.state === 'HOLD';
  const pct = program
    ? Math.round((program.completedLines / Math.max(1, program.totalLines)) * 100)
    : exec?.status === 'completed'
      ? 100
      : 0;
  const jobName = exec ? jobs.find((j) => j.id === exec.jobId)?.name : undefined;
  const connected = m && !['DISCONNECTED', 'CONNECTION_LOST', 'CONNECTING'].includes(m.state);
  const active = exec?.status === 'running';
  // Stopping is never gated (docs/safety.md §2.5): Feed hold and Software stop stay available
  // whenever the machine is connected, and above all while a job runs, whatever state GRBL reports.
  const canStop = Boolean(connected) || active || Boolean(program);
  const now = useNow(active);
  const cut = useRunningCut(active ? exec : null);
  const feedPercent = m?.feedOverridePercent ?? m?.status?.overrides.feed ?? 100;
  const feedWarning = feedOverrideWarning(feedPercent, cut);

  // A click shows at once what it asked for, until the machine reports the new state.
  const [pending, setPending] = useState<{ kind: Pending; since: number } | null>(null);
  const reached =
    pending &&
    (pending.kind === 'hold'
      ? m?.state === 'HOLD'
      : pending.kind === 'resume'
        ? m?.state !== 'HOLD'
        : !program && m?.state !== 'RUNNING' && m?.state !== 'HOLD');
  useEffect(() => {
    if (!pending) return;
    if (reached) return setPending(null);
    const id = window.setTimeout(() => {
      setPending(null);
      notify('error', `No answer from the machine within ${ANSWER_TIMEOUT_MS / 1000} s. Use the physical E-stop if it is still moving.`);
    }, ANSWER_TIMEOUT_MS - (Date.now() - pending.since));
    return () => window.clearTimeout(id);
  }, [pending, reached, notify]);
  const send = (kind: Pending, action: 'feed_hold' | 'resume' | 'software_stop') => {
    setPending({ kind, since: Date.now() });
    void act(() => api.action(action)).then((r) => {
      if (r === undefined) setPending(null);
    });
  };
  const label = (kind: Pending, text: string) => (pending?.kind === kind ? PENDING_LABEL[kind] : text);
  const elapsedMs = exec
    ? (exec.finishedAt ? Date.parse(exec.finishedAt) : now) - Date.parse(exec.startedAt)
    : 0;
  const done = program?.completedLines ?? exec?.completedLines ?? 0;
  const fraction = exec ? done / Math.max(1, exec.totalLines) : 0;
  // Linear extrapolation over lines, as senders do; shown once there is enough progress.
  const remainingMs =
    active && !held && fraction > 0.02 ? (elapsedMs * (1 - fraction)) / fraction : null;

  const chip = (
      <span
        data-testid="machine-state-chip"
        className={
          'shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] ' +
          (m?.state === 'HOLD'
            ? 'bg-warn/15 text-warn'
            : m?.state === 'RUNNING'
              ? 'bg-primary/15 text-teal-ink'
              : m?.state === 'ALARM'
                ? 'bg-danger/15 text-danger'
                : 'bg-muted text-muted-foreground')
        }
      >
        {stateLabel(m?.state, m?.status?.subState)}
      </span>
  );

  // The full controls only while something runs or can move: a job, motion, a hold, an alarm, or
  // a stop the operator just asked for. Idle, a slim line keeps the state and the E-stop note; as
  // soon as the machine moves the state change arrives at once and the full bar is back.
  const running =
    active ||
    Boolean(program) ||
    pending !== null ||
    ['RUNNING', 'HOLD', 'JOGGING', 'HOMING', 'PROBING', 'TOOL_CHANGE', 'ALARM'].includes(
      m?.state ?? '',
    );
  if (!running) {
    return (
      <section
        aria-label="Execution"
        data-testid="execution-bar-idle"
        className="flex items-center gap-3 px-1 text-xs"
      >
        {chip}
        <span
          className="truncate text-muted-foreground"
          title={jobName ?? undefined}
          data-testid="execution-status"
        >
          {exec && jobName
            ? `Last job: ${jobName} · ${exec.status} · ${done}/${exec.totalLines} lines`
            : 'No job running'}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
          <Hand className="size-3.5" /> Emergency: the physical E-stop on the machine. Software stop
          is not an emergency stop.
        </span>
      </section>
    );
  }

  return (
    <section
      aria-label="Execution"
      className="flex items-center gap-4 rounded-xl border bg-panel px-3 py-2"
    >
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="flex min-w-0 items-center gap-2">
            {chip}
            <span className="truncate font-semibold" title={jobName ?? undefined}>
              {jobName ?? 'No job running'}
            </span>
          </span>
          <span data-testid="execution-status" className="shrink-0 font-mono text-muted-foreground">
            {exec ? `${exec.status} · ${done}/${exec.totalLines} lines` : '—'}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded bg-muted">
          <div
            className="h-full bg-primary transition-[width]"
            style={{ width: `${pct}%` }}
            data-testid="execution-progress"
          />
        </div>
        {/* Reserved line (error, else times): content never grows the bar and shrinks the 3D view. */}
        {exec?.error ? (
          <span className="h-4 truncate text-xs text-danger" title={exec.error}>
            {exec.error}
          </span>
        ) : (
          <span className="flex h-4 justify-between font-mono text-[11px] text-muted-foreground">
            <span data-testid="execution-elapsed">
              {exec ? `${duration(elapsedMs)} elapsed` : ''}
            </span>
            <span>{remainingMs !== null ? `~${duration(remainingMs)} left` : ''}</span>
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <Button
            variant="warn"
            disabled={!canStop}
            onClick={() => send('hold', 'feed_hold')}
            aria-busy={pending?.kind === 'hold'}
            title="GRBL feed hold (!): decelerates and keeps position; resumable. Does not stop the manual spindle."
          >
            <Pause /> {label('hold', 'Feed hold')}
          </Button>
          <Button
            variant="secondary"
            disabled={!held && pending?.kind !== 'resume'}
            onClick={() => send('resume', 'resume')}
            aria-busy={pending?.kind === 'resume'}
            title="Cycle start (~)"
          >
            <Play /> {label('resume', 'Resume')}
          </Button>
          <Button
            variant="danger"
            disabled={!canStop}
            onClick={() => send('stop', 'software_stop')}
            aria-busy={pending?.kind === 'stop'}
            title="Feed hold, then soft reset. Ends the job; position must be re-referenced. NOT an emergency stop."
          >
            <OctagonX /> {label('stop', 'Software stop')}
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
            current={feedPercent}
            disabled={!connected}
            onChange={(delta) => act(() => api.action('set_feed_override', { deltaPercent: delta }))}
          />
        </div>
        {feedWarning && (
          <span
            role="status"
            className="flex items-center gap-1 text-[11px] text-amber-700"
            data-testid="feed-warning"
          >
            <TriangleAlert className="size-3.5 shrink-0" /> {feedWarning}
          </span>
        )}
        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Hand className="size-3.5" /> Emergency: the physical E-stop on the machine. Software stop
          is not an emergency stop.
        </span>
      </div>
    </section>
  );
}

type RunningCut = { toolType: string; diameterMm: number; depthPerPassMm: number };

/** Tool and depth per pass of the running job, read once per revision from its spec. */
function useRunningCut(exec: { jobId: string; revisionId: string } | null | undefined) {
  const [cut, setCut] = useState<{ revisionId: string; cut: RunningCut | null } | null>(null);
  const revisionId = exec?.revisionId ?? null;
  const jobId = exec?.jobId ?? null;
  useEffect(() => {
    if (!revisionId || !jobId || cut?.revisionId === revisionId) return;
    let live = true;
    void api
      .action<{
        spec: { tool?: { type?: string; diameterMm?: number }; cutting?: { depthPerPassMm?: number } } | null;
      }>('get_job', { jobId })
      .then((job) => {
        const d = job.spec?.tool?.diameterMm;
        const depth = job.spec?.cutting?.depthPerPassMm;
        if (live)
          setCut({
            revisionId,
            cut:
              typeof d === 'number' && typeof depth === 'number'
                ? { toolType: job.spec?.tool?.type ?? 'flat-end-mill', diameterMm: d, depthPerPassMm: depth }
                : null,
          });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [revisionId, jobId, cut?.revisionId]);
  return revisionId && cut?.revisionId === revisionId ? cut.cut : null;
}

function FeedOverride({
  current,
  disabled,
  onChange,
}: {
  /** The feed override as the server knows it: it updates at once after each click. */
  current: number;
  disabled: boolean;
  /** A change in percent: the server adds it to the override it knows. */
  onChange: (deltaPercent: number) => void;
}) {
  const step = (delta: number) => onChange(delta);
  return (
    <div role="group" aria-label="Feed override" className="flex items-center gap-1 text-xs">
      <span className="text-muted-text">Feed</span>
      <Button
        size="icon"
        variant="outline"
        disabled={disabled || current <= 10}
        aria-label="Feed 10 percent less"
        onClick={() => step(-10)}
      >
        <Minus />
      </Button>
      <span className="w-12 text-center font-mono text-sm" data-testid="feed-override">
        {current}%
      </span>
      <Button
        size="icon"
        variant="outline"
        disabled={disabled || current >= 200}
        aria-label="Feed 10 percent more"
        onClick={() => step(10)}
      >
        <Plus />
      </Button>
    </div>
  );
}
