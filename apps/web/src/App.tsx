import { ExternalLink, Maximize2, Minimize2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentChatPanel } from '@/components/agent-chat-panel';
import { ArtworkPanel } from '@/components/artwork-panel';
import { CameraPanel } from '@/components/camera-panel';
import { ConsolePanel } from '@/components/console-panel';
import { ExecutionBar } from '@/components/execution-bar';
import { JobsPanel } from '@/components/jobs-panel';
import { PositionPanel } from '@/components/position-panel';
import { SetupPanel } from '@/components/setup-panel';
import { SimPanel } from '@/components/sim-panel';
import { StatusBar } from '@/components/status-bar';
import { Tabs } from '@/components/ui/tabs';
import { WorkpiecePanel } from '@/components/workpiece-panel';
import { Workspace3D } from '@/components/workspace-3d';
import { cn } from '@/lib/utils';
import { StoreProvider, useStore } from '@/state/store';

export function App() {
  return (
    <StoreProvider>
      <Layout />
    </StoreProvider>
  );
}

function Layout() {
  const { approvals, tab, setTab, state } = useStore();
  const pending = approvals.filter((a) => a.status === 'pending' || a.status === 'approved').length;
  // Expanded: the right-hand panel (chat, jobs, artwork, …) floats over the workspace. Only CSS
  // changes, so the embedded chat keeps its page and conversation.
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);
  const agentUrl = state?.agent.url ?? null;
  return (
    <div className="flex h-full flex-col">
      {expanded && (
        <div
          className="fixed inset-x-0 top-12 bottom-0 z-30 bg-black/50"
          aria-hidden
          onClick={() => setExpanded(false)}
        />
      )}
      <StatusBar />
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-auto p-2 md:grid-cols-[300px_1fr] xl:grid-cols-[300px_1fr_440px]">
        {/* Fixed shares of the column: extra text scrolls inside a panel instead of resizing it
            and pushing the panel below. */}
        <div className="flex min-h-0 flex-col gap-2">
          <div className="flex min-h-[240px] flex-[11_1_0%] flex-col">
            <SetupPanel />
          </div>
          <div className="flex min-h-[240px] flex-[9_1_0%] flex-col">
            <PositionPanel />
          </div>
        </div>
        <div className="flex min-h-[460px] flex-col gap-2">
          <section
            aria-label="Workspace"
            className="min-h-0 flex-1 overflow-hidden rounded-md border bg-panel"
          >
            <Workspace3D />
          </section>
          <ExecutionBar />
        </div>
        <div className="flex min-h-[520px] flex-col gap-2 md:col-span-2 xl:col-span-1">
          <Tabs
            className={cn(
              expanded
                ? 'fixed inset-x-3 top-14 bottom-3 z-40 shadow-2xl md:inset-x-[8%]'
                : 'min-h-[300px] flex-1',
            )}
            actions={
              <>
                {tab === 'assistant' && agentUrl && (
                  <a
                    href={agentUrl}
                    target="_blank"
                    rel="noopener"
                    className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                    title="Open the chat in its own browser tab"
                    aria-label="Open chat in a new tab"
                  >
                    <ExternalLink className="size-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  title={expanded ? 'Back to the workspace (Esc)' : 'Enlarge this panel'}
                  aria-label={expanded ? 'Shrink panel' : 'Enlarge panel'}
                  aria-pressed={expanded}
                  onClick={() => setExpanded((e) => !e)}
                >
                  {expanded ? (
                    <Minimize2 className="size-3.5" />
                  ) : (
                    <Maximize2 className="size-3.5" />
                  )}
                </button>
              </>
            }
            active={tab}
            onChange={(id) => setTab(id as typeof tab)}
            tabs={[
              {
                id: 'assistant',
                label: 'Assistant',
                content: <AgentChatPanel />,
                keepMounted: true,
                scroll: false,
              },
              {
                id: 'jobs',
                label: (
                  <span>
                    Jobs
                    {pending > 0 && (
                      <span className="ml-1 rounded bg-warn px-1 text-[10px] text-black">
                        {pending}
                      </span>
                    )}
                  </span>
                ),
                content: <JobsPanel />,
              },
              { id: 'artwork', label: 'Artwork', content: <ArtworkPanel /> },
              { id: 'setup', label: 'Workpiece & tools', content: <WorkpiecePanel /> },
              { id: 'camera', label: 'Camera', content: <CameraPanel /> },
            ]}
          />
          <Tabs
            className="h-56 shrink-0"
            tabs={[
              { id: 'console', label: 'Console', content: <ConsolePanel /> },
              { id: 'sim', label: 'Simulation', content: <SimPanel /> },
            ]}
          />
        </div>
      </main>
      <Toasts />
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useStore();
  return (
    <div
      className="pointer-events-none fixed bottom-3 left-1/2 z-50 flex -translate-x-1/2 flex-col gap-2"
      role="status"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            'pointer-events-auto flex max-w-xl items-start gap-2 rounded-md border px-3 py-2 text-sm shadow-lg',
            t.kind === 'error' ? 'border-danger/60 bg-panel text-danger' : 'bg-panel',
          )}
        >
          <span className="flex-1">{t.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
