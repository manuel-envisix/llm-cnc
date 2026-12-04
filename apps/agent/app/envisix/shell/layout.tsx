import { AgentSidebar } from "@agent-native/toolkit/app/chat";
import { type ReactNode, useEffect, useState } from "react";

import { ChatComposerContextProvider } from "@/components/ChatComposerContext";
import { TAB_ID } from "@/lib/tab-id";
import { ExecutionBar } from "@/envisix/components/execution-bar";
import { StatusBar } from "@/envisix/components/status-bar";
import { StoreProvider } from "@/envisix/state/store";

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
          <StatusBar />
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <AgentSidebar
              composerContextProvider={ChatComposerContextProvider}
              position="right"
              defaultOpen
              defaultSidebarWidth={360}
              showCollapseButton
              storageKey="envisix-workspace"
              browserTabId={TAB_ID}
              agentPageHref="/settings/agent"
            >
              <main className="h-full min-h-0 min-w-0 flex-1 overflow-auto">{children}</main>
            </AgentSidebar>
          </div>
          <div className="shrink-0 border-t bg-panel p-2">
            <ExecutionBar />
          </div>
        </StoreProvider>
      ) : null}
    </div>
  );
}
