import { Bot } from 'lucide-react';
import { useStore } from '@/state/store';

/**
 * The agent chat is Agent-Native's own chat UI (apps/agent), embedded here. There is no second
 * chat implementation in the workspace: messages, tool calls and approval cards all come from the
 * framework. The agent and this GUI share state through the Envisix actions (view_screen,
 * navigate_ui) and the server event stream.
 */
export function AgentChatPanel() {
  const { state } = useStore();
  const url = state?.agent.url;
  if (!url) {
    return (
      <div className="space-y-2 p-3 text-sm text-muted-foreground" data-testid="agent-chat-missing">
        <p className="flex items-center gap-2 font-medium text-foreground">
          <Bot className="size-4" /> Agent not configured
        </p>
        <p>
          The assistant runs in the Agent-Native sidecar (<code>apps/agent</code>). Start everything
          with <code>pnpm dev</code>, or set <code>ENVISIX_AGENT_URL</code> and{' '}
          <code>ENVISIX_AGENT_TOKEN</code> for the server.
        </p>
      </div>
    );
  }
  return (
    <iframe
      title="Envisix agent chat"
      data-testid="agent-chat"
      src={url}
      className="h-full min-h-[420px] w-full border-0"
      allow="clipboard-write; microphone"
    />
  );
}
