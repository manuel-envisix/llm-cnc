import { AgentSidebar } from '@agent-native/toolkit/app/chat';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';

import { ChatComposerContextProvider } from '@/components/ChatComposerContext';
import { TAB_ID } from '@/lib/tab-id';
import { ExecutionBar } from '@/envisix/components/execution-bar';
import { StatusBar } from '@/envisix/components/status-bar';
import { AlarmBanner } from '@/envisix/shell/alarm-banner';
import { Drawer } from '@/envisix/shell/drawer';
import { pageOfPath, pathOfPage } from '@/envisix/shell/workspace-paths';
import { StoreProvider, useStore } from '@/envisix/state/store';

/**
 * The Envisix workspace: header, page, execution bar, and the framework's agent sidebar in the same
 * React tree (ADR-0011). The sidebar wraps the routes once, so the conversation survives page
 * changes. The workspace talks to the machine server only through /machine/* (see
 * server/routes/machine).
 */
export function EnvisixLayout({ children }: { children: ReactNode }) {
  // The store opens the event stream and the three.js views need a browser.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <div className="envisix-workspace flex h-screen min-h-0 w-full flex-col bg-background text-foreground">
      {mounted ? (
        <StoreProvider>
          <Shell>{children}</Shell>
        </StoreProvider>
      ) : null}
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { state, registerNavigate, reportPage } = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawer, setDrawer] = useState(false);
  const page = pageOfPath(location.pathname);

  // Agent navigation and the page the agent can see.
  useEffect(() => {
    registerNavigate((target) => navigate(pathOfPage(target)));
    return () => registerNavigate(null);
  }, [navigate, registerNavigate]);
  useEffect(() => {
    if (page) reportPage(page);
  }, [page, reportPage]);

  // A job that starts opens Operate. Leaving it while the job runs shows a banner.
  const running = state?.execution?.status === 'running';
  const wasRunning = useRef(false);
  useEffect(() => {
    if (running && !wasRunning.current && page !== 'operate') navigate('/operate');
    wasRunning.current = running;
  }, [running, page, navigate]);

  return (
    <>
      <StatusBar drawerOpen={drawer} onToggleDrawer={() => setDrawer((d) => !d)} />
      <AlarmBanner />
      {running && page !== 'operate' && (
        <div
          role="status"
          data-testid="job-banner"
          className="flex h-10 shrink-0 items-center gap-3 border-b bg-warn-surface px-4 text-sm text-warn-ink"
        >
          A job is running.
          <Link to="/operate" className="font-semibold underline">
            Back to Operate
          </Link>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <AgentSidebar
          composerContextProvider={ChatComposerContextProvider}
          position="right"
          defaultOpen
          defaultSidebarWidth={340}
          showCollapseButton
          storageKey="envisix-workspace"
          browserTabId={TAB_ID}
          agentPageHref="/settings/agent"
        >
          <main className="h-full min-h-0 min-w-0 flex-1 overflow-auto">{children}</main>
        </AgentSidebar>
      </div>
      {drawer && <Drawer onClose={() => setDrawer(false)} />}
      <div className="shrink-0 border-t bg-panel p-2">
        <ExecutionBar />
      </div>
    </>
  );
}
