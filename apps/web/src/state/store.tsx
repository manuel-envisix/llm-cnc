import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, errorMessage } from '@/lib/api';
import type {
  Approval,
  ChatMessage,
  Execution,
  JobSummary,
  Preview,
  ServerState,
} from '@/lib/types';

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

interface Store {
  connected: boolean;
  state: ServerState | null;
  jobs: JobSummary[];
  approvals: Approval[];
  executions: Execution[];
  messages: ChatMessage[];
  consoleLines: ConsoleLine[];
  selectedJobId: string | null;
  preview: Preview | null;
  toasts: Toast[];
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
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [consoleLines, setConsoleLines] = useState<ConsoleLine[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const selectedRef = useRef<string | null>(null);
  const knownJobs = useRef(new Set<string>());

  const notify = useCallback((kind: Toast['kind'], text: string) => {
    const id = ++seq;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(
      () => setToasts((t) => t.filter((x) => x.id !== id)),
      kind === 'error' ? 8000 : 4000,
    );
  }, []);

  const loadPreview = useCallback(async (jobId: string | null, list?: JobSummary[]) => {
    if (!jobId) return setPreview(null);
    const job = (list ?? []).find((j) => j.id === jobId);
    const revisionId = job?.currentRevision?.id;
    if (!revisionId) return;
    try {
      setPreview(await api.get<Preview>(`/api/revisions/${revisionId}/preview`));
    } catch {
      setPreview(null);
    }
  }, []);

  const refreshJobs = useCallback(async () => {
    const [j, a, e] = await Promise.all([
      api.get<JobSummary[]>('/api/jobs'),
      api.get<Approval[]>('/api/approvals'),
      api.get<Execution[]>('/api/executions'),
    ]);
    setJobs(j);
    setApprovals(a);
    setExecutions(e);
    // Auto-select a newly created job (e.g. from the assistant), or the newest one.
    const fresh = j.find((x) => !knownJobs.current.has(x.id));
    const isFirstLoad = knownJobs.current.size === 0 && !selectedRef.current;
    for (const x of j) knownJobs.current.add(x.id);
    const pick = fresh && !isFirstLoad ? fresh : !selectedRef.current ? j[0] : undefined;
    if (pick) {
      selectedRef.current = pick.id;
      setSelectedJobId(pick.id);
    }
    await loadPreview(selectedRef.current, j);
  }, [loadPreview]);

  const refresh = useCallback(async () => {
    const [s, assistant] = await Promise.all([
      api.get<ServerState>('/api/state'),
      api.get<{ messages: ChatMessage[] }>('/api/assistant'),
    ]);
    setState(s);
    setMessages(assistant.messages);
    await refreshJobs();
  }, [refreshJobs]);

  // Event stream with reconnect.
  useEffect(() => {
    let ws: WebSocket | null = null;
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
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/api/events`);
      ws.onopen = () => {
        setConnected(true);
        void refresh().catch(() => undefined);
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(open, 1000);
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as { type: string; [k: string]: unknown };
        switch (msg.type) {
          case 'machine':
            setState((s) =>
              s
                ? {
                    ...s,
                    machine: msg.snapshot as ServerState['machine'],
                    armed: (msg.snapshot as { armed?: boolean }).armed ?? s.armed,
                  }
                : s,
            );
            break;
          case 'simulation':
            setState((s) => (s ? { ...s, simulation: msg.state as ServerState['simulation'] } : s));
            break;
          case 'workspace':
            setState((s) => (s ? { ...s, workspace: msg.state as ServerState['workspace'] } : s));
            scheduleJobs();
            break;
          case 'assistant':
            setMessages((m) =>
              m.some((x) => x.id === (msg.message as ChatMessage).id)
                ? m
                : [...m, msg.message as ChatMessage],
            );
            break;
          case 'execution':
            setState((s) => (s ? { ...s, execution: msg.execution as Execution } : s));
            scheduleJobs();
            break;
          case 'jobs':
          case 'approvals':
            scheduleJobs();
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
      ws?.close();
    };
  }, [refresh, refreshJobs]);

  const value = useMemo<Store>(
    () => ({
      connected,
      state,
      jobs,
      approvals,
      executions,
      messages,
      consoleLines,
      selectedJobId,
      preview,
      toasts,
      selectJob(id) {
        selectedRef.current = id;
        setSelectedJobId(id);
        void loadPreview(id, jobs);
      },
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
      messages,
      consoleLines,
      selectedJobId,
      preview,
      toasts,
      loadPreview,
      refresh,
      notify,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
