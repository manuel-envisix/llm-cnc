import { Bot } from 'lucide-react';
import { useRef } from 'react';
import { useStore } from '@/envisix/state/store';

/** Agent-Native's embedded-theme message: the chat follows the (dark) workspace. */
const THEME_MESSAGE = { type: 'agent-native-theme-update', theme: 'dark', isDark: true };

/**
 * The agent chat is Agent-Native's own chat UI (apps/agent), embedded here. There is no second
 * chat implementation in the workspace: messages, tool calls and approval cards all come from the
 * framework. The agent and this GUI share state through the Envisix actions (view_screen,
 * navigate_ui) and the server event stream.
 */
export function AgentChatPanel() {
  const { state } = useStore();
  const url = state?.agent.url;
  const frame = useRef<HTMLIFrameElement>(null);
  /** The chat app hydrates after `load`; repeat the message until its listener is surely up. */
  const syncTheme = () => {
    if (!url) return;
    const origin = new URL(url, window.location.href).origin;
    for (const delay of [0, 500, 1500, 4000]) {
      window.setTimeout(
        () => frame.current?.contentWindow?.postMessage(THEME_MESSAGE, origin),
        delay,
      );
    }
  };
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
      ref={frame}
      onLoad={syncTheme}
      title="Envisix agent chat"
      data-testid="agent-chat"
      src={url}
      className="block h-full w-full border-0"
      allow="clipboard-write; microphone"
    />
  );
}
