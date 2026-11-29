import { Bot, Send, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { ChatMessage } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useStore } from '@/state/store';

const EXAMPLE = 'Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.';

export function AssistantPanel() {
  const { messages, state, act } = useStore();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  const send = async (value: string) => {
    if (!value.trim() || sending) return;
    setSending(true);
    setText('');
    await act(() => api.post<ChatMessage>('/api/assistant/messages', { text: value }));
    setSending(false);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-1.5 text-[11px] text-muted-foreground">
        <Bot className="size-3.5" /> {state?.assistant.label ?? 'Assistant'} · creates job specs;
        cannot move the machine
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-3" data-testid="assistant-messages">
        {messages.length === 0 && (
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              Describe what you want to make. The assistant creates a structured machining job; you
              validate, approve and start it.
            </p>
            <Button size="sm" variant="outline" onClick={() => setText(EXAMPLE)}>
              Try: “{EXAMPLE}”
            </Button>
          </div>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={cn(
              'max-w-[92%] rounded-md px-3 py-2 text-sm',
              m.role === 'user' ? 'ml-auto bg-primary/15' : 'bg-muted',
            )}
            data-role={m.role}
          >
            <p className="whitespace-pre-wrap">{m.text}</p>
            {m.toolCalls && m.toolCalls.length > 0 && (
              <details className="mt-1 text-[11px] text-muted-foreground">
                <summary className="cursor-pointer">
                  <Wrench className="mr-1 inline size-3" />
                  {m.toolCalls.map((c) => c.name).join(', ')}
                </summary>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">
                  {JSON.stringify(m.toolCalls, null, 1).slice(0, 3000)}
                </pre>
              </details>
            )}
          </div>
        ))}
        {sending && <p className="text-xs text-muted-foreground">Thinking…</p>}
        <div ref={end} />
      </div>
      <form
        className="flex gap-2 border-t p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <Input
          aria-label="Message the assistant"
          placeholder="e.g. engrave “JONAS”, centred, 3 mm deep"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" size="icon" aria-label="Send" disabled={sending || !text.trim()}>
          <Send />
        </Button>
      </form>
    </div>
  );
}
