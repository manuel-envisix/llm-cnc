import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, errorMessage } from '@/envisix/lib/api';
import type { WorkspacePage } from '@/envisix/shell/workspace-paths';
import type { Approval, Execution, JobSummary, Preview, ServerState } from '@/envisix/lib/types';

export interface ConsoleLine {
  id: number;
  text: string;
  direction: 'in' | 'out' | 'info';
}

export interface Toast {
  id: number;
  kind: 'error' | 'info';
  text: string;
}

export type { WorkspacePage } from '@/envisix/shell/workspace-paths';

/** Old tab names of navigate_ui, mapped to the page that now holds the content. */
const LEGACY_PAGES: Record<string, WorkspacePage | null> = {
  artwork: 'cam',
  setup: 'tools',
  assistant: null,
  camera: null,
};

interface Store {
  connected: boolean;
  state: ServerState | null;
  jobs: JobSummary[];
  approvals: Approval[];
  executions: Execution[];
  consoleLines: ConsoleLine[];
  selectedJobId: string | null;
  /** Current staged artwork and a counter that changes whenever it is updated (GUI or agent). */
  artwork: { id: string | null; revision: number };
  preview: Preview | null;
  /** Shapes the agent asked to select on the CAM page (select_cam_objects); n changes each time. */
  camSelectRequest: { shapes: number[]; n: number } | null;
  /** The CAM page reports its selection and active tool to the agent (view_screen). */
  reportCam(cam: { artworkId: string | null; selection: number[]; tool: string }): void;
  toasts: Toast[];
  /** Open page; shared with the agent (view_screen / navigate_ui). Set by the layout from the route. */
  page: WorkspacePage;
  /** The layout registers how the agent opens a page. */
  registerNavigate(fn: ((page: WorkspacePage) => void) | null): void;
  /** The layout reports the page the router shows. */
  reportPage(page: WorkspacePage): void;
  selectJob(id: string | null): void;
  refresh(): Promise<void>;
  /** Runs an API action, reporting failures as a toast. Returns undefined on failure. */
  act<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined>;
  notify(kind: Toast['kind'], text: string): void;
  dismissToast(id: number): void;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
}

let seq = 0;

export function StoreProvider({ children }: { children: ReactNode }) {
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<ServerState | null>(null);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [executions, setExecutions] = useState<Execution[]>([]);
  const [consoleLines, setConsoleLines] = useState<ConsoleLine[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [artwork, setArtwork] = useState<{ id: string | null; revision: number }>({
    id: null,
    revision: 0,
  });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [camSelectRequest, setCamSelectRequest] = useState<Store['camSelectRequest']>(null);
  /** The execution whose job was last selected automatically (once per execution). */
  const followedExecution = useRef<string | null>(null);
  const lastExecutionKey = useRef<string>('');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [page, setPage] = useState<WorkspacePage>('prepare');
  const navigateRef = useRef<((page: WorkspacePage) => void) | null>(null);
  const selectedRef = useRef<string | null>(null);
  const jobsRef = useRef<JobSummary[]>([]);
  const knownJobs = useRef(new Set<string>());

  const notify = useCallback((kind: Toast['kind'], text: string) => {
    const id = ++seq;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(
      () => setToasts((t) => t.filter((x) => x.id !== id)),
      kind === 'error' ? 8000 : 4000,
    );
  }, []);

  /**
   * The preview validates the whole program on the machine server (seconds for 10,000 lines), so
   * it loads only when the revision or the setup it is validated against changed, never on job
   * progress. Reloading it twice a second during a job blocked the server.
   */
  const previewKey = useRef<string | null>(null);
  const contextKey = useRef<string>('');
  /** State, alarm and arming of the last machine snapshot: a change renders urgently. */
  const machineKey = useRef<string>('');
  const loadPreview = useCallback(async (jobId: string | null, force = false) => {
    if (!jobId) {
      previewKey.current = null;
      return setPreview(null);
    }
    const revisionId = jobsRef.current.find((j) => j.id === jobId)?.currentRevision?.id;
    if (!revisionId) return;
    const key = `${revisionId}|${contextKey.current}`;
    if (!force && key === previewKey.current) return;
    previewKey.current = key;
    try {
      setPreview(
        await api.action<Preview>('get_job_preview', { revisionId, includeSegments: true }),
      );
    } catch {
      previewKey.current = null;
      setPreview(null);
    }
  }, []);

  /** GUI → agent: report what the operator is looking at. */
  const reportContext = useCallback(
    (ctx: {
      tab?: WorkspacePage;
      jobId?: string | null;
      cam?: { artworkId: string | null; selection: number[]; tool: string };
    }) => {
      void api.action('set_ui_context', ctx).catch(() => undefined);
    },
    [],
  );
  const reportCam = useCallback(
    (cam: { artworkId: string | null; selection: number[]; tool: string }) => reportContext({ cam }),
    [reportContext],
  );

  const selectJob = useCallback(
    (id: string | null) => {
      selectedRef.current = id;
      setSelectedJobId(id);
      reportContext({ jobId: id });
      void loadPreview(id);
    },
    [loadPreview, reportContext],
  );

  const registerNavigate = useCallback((fn: ((page: WorkspacePage) => void) | null) => {
    navigateRef.current = fn;
  }, []);

  const reportPage = useCallback(
    (next: WorkspacePage) => {
      setPage(next);
      reportContext({ tab: next });
    },
    [reportContext],
  );

  const refreshJobs = useCallback(async () => {
    const [j, a, e] = await Promise.all([
      api.action<JobSummary[]>('list_jobs'),
      api.action<Approval[]>('list_approvals'),
      api.action<Execution[]>('list_executions'),
    ]);
    jobsRef.current = j;
    setJobs(j);
    setApprovals(a);
    setExecutions(e);
    // Auto-select a newly created job (e.g. from the agent), or the newest one.
    const fresh = j.find((x) => !knownJobs.current.has(x.id));
    const isFirstLoad = knownJobs.current.size === 0 && !selectedRef.current;
    for (const x of j) knownJobs.current.add(x.id);
    const pick = fresh && !isFirstLoad ? fresh : !selectedRef.current ? j[0] : undefined;
    if (pick) {
      selectedRef.current = pick.id;
      setSelectedJobId(pick.id);
      reportContext({ jobId: pick.id });
    }
    await loadPreview(selectedRef.current);
  }, [loadPreview, reportContext]);

  const refresh = useCallback(async () => {
    setState(await api.action<ServerState>('get_workspace_state'));
    await refreshJobs();
  }, [refreshJobs]);

  // Event stream with reconnect (server → GUI, including agent navigation).
  useEffect(() => {
    let source: EventSource | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let jobsTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleJobs = () => {
      if (jobsTimer) return;
      jobsTimer = setTimeout(() => {
        jobsTimer = null;
        void refreshJobs().catch(() => undefined);
      }, 150);
    };
    const open = () => {
      // Server-sent events relayed by the proxy of this app (ADR-0011). EventSource reconnects on
      // its own, but a closed source (server restart) needs a new one.
      source = new EventSource('/machine/events');
      source.onopen = () => {
        setConnected(true);
        reportContext({ jobId: selectedRef.current });
        void refresh().catch(() => undefined);
      };
      source.onerror = () => {
        setConnected(false);
        if (source?.readyState === EventSource.CLOSED) {
          source.close();
          if (!closed) retry = setTimeout(open, 1000);
        }
      };
      source.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as { type: string; [k: string]: unknown };
        switch (msg.type) {
          case 'mode':
            void refresh().catch(() => undefined);
            break;
          case 'machine': {
            const snapshot = msg.snapshot as ServerState['machine'] & {
              armed?: boolean;
              alarm?: { code?: number } | null;
            };
            const apply = () =>
              setState((s) =>
                s ? { ...s, machine: snapshot, armed: snapshot.armed ?? s.armed } : s,
              );
            // State, alarm and arming render at once. Position updates arrive ten times a second;
            // as urgent updates they restart a page change before it commits, so they render
            // as a transition.
            const urgentKey = `${snapshot.state}|${snapshot.alarm?.code ?? ''}|${snapshot.armed}`;
            if (urgentKey !== machineKey.current) {
              machineKey.current = urgentKey;
              apply();
            } else startTransition(apply);
            {
              // A new work zero, tool or travel changes the validation the preview shows.
              const key = (msg.snapshot as { executionContextKey?: string }).executionContextKey;
              if (key && key !== contextKey.current) {
                contextKey.current = key;
                void loadPreview(selectedRef.current);
              }
            }
            break;
          }
          case 'simulation':
            startTransition(() =>
              setState((s) =>
                s ? { ...s, simulation: msg.state as ServerState['simulation'] } : s,
              ),
            );
            break;
          case 'workspace':
            setState((s) => (s ? { ...s, workspace: msg.state as ServerState['workspace'] } : s));
            scheduleJobs();
            // Workpiece, spoilboard or tool changed: the preview's validation may differ.
            void loadPreview(selectedRef.current, true);
            break;
          case 'execution': {
            const execution = msg.execution as Execution;
            setState((s) => (s ? { ...s, execution } : s));
            // Progress arrives twice a second during a job; only a start or an end changes the
            // job lists.
            const executionKey = `${execution.id}|${execution.status}`;
            const statusChanged = executionKey !== lastExecutionKey.current;
            lastExecutionKey.current = executionKey;
            // A job that starts becomes the selected one once, so the 3D view shows its path.
            if (execution.status === 'running' && followedExecution.current !== execution.id) {
              followedExecution.current = execution.id;
              if (selectedRef.current !== execution.jobId) selectJob(execution.jobId);
            }
            if (statusChanged) scheduleJobs();
            break;
          }
          case 'jobs':
          case 'approvals':
            scheduleJobs();
            break;
          case 'ui': {
            // Agent → GUI: navigate_ui, or a job the agent just created.
            const command = msg.command as { tab?: string; jobId?: string; camSelection?: number[] };
            if (command.camSelection) {
              const shapes = command.camSelection;
              setCamSelectRequest((r) => ({ shapes, n: (r?.n ?? 0) + 1 }));
            }
            if (command.tab) {
              const target =
                command.tab in LEGACY_PAGES
                  ? LEGACY_PAGES[command.tab]
                  : (command.tab as WorkspacePage);
              if (target) navigateRef.current?.(target);
            }
            if (command.jobId) {
              selectedRef.current = command.jobId;
              setSelectedJobId(command.jobId);
              reportContext({ jobId: command.jobId });
              scheduleJobs();
            }
            break;
          }
          case 'artwork':
            setArtwork((a) => ({ id: String(msg.artworkId), revision: a.revision + 1 }));
            break;
          case 'console':
            setConsoleLines((l) => [
              ...l.slice(-300),
              {
                id: ++seq,
                text: String(msg.line),
                direction: msg.direction as ConsoleLine['direction'],
              },
            ]);
            break;
        }
      };
    };
    open();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (jobsTimer) clearTimeout(jobsTimer);
      source?.close();
    };
  }, [refresh, refreshJobs, reportContext, selectJob, loadPreview]);

  const value = useMemo<Store>(
    () => ({
      connected,
      state,
      jobs,
      approvals,
      executions,
      consoleLines,
      selectedJobId,
      artwork,
      preview,
      camSelectRequest,
      reportCam,
      toasts,
      page,
      registerNavigate,
      reportPage,
      selectJob,
      refresh,
      async act(fn, success) {
        try {
          const r = await fn();
          if (success) notify('info', success);
          return r;
        } catch (err) {
          notify('error', errorMessage(err));
          return undefined;
        }
      },
      notify,
      dismissToast(id) {
        setToasts((t) => t.filter((x) => x.id !== id));
      },
    }),
    [
      connected,
      state,
      jobs,
      approvals,
      executions,
      consoleLines,
      selectedJobId,
      artwork,
      preview,
      camSelectRequest,
      reportCam,
      toasts,
      page,
      registerNavigate,
      reportPage,
      selectJob,
      refresh,
      notify,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
