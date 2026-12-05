import { useEffect, useRef, useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { Input } from '@/envisix/components/ui/input';
import { api } from '@/envisix/lib/api';
import { cn } from '@/envisix/lib/utils';
import { useStore } from '@/envisix/state/store';

/** Local operator console. Disabled while a job runs; non-query lines invalidate references. */
export function ConsolePanel() {
  const { consoleLines, state, act } = useStore();
  const [line, setLine] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [consoleLines.length]);
  const allowed = state && ['IDLE', 'CONNECTED_UNKNOWN', 'ALARM'].includes(state.machine.state);

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-auto bg-background/60 p-2 font-mono text-xs">
        {consoleLines.map((l) => (
          <div
            key={l.id}
            className={cn(
              l.direction === 'out' && 'text-primary',
              l.direction === 'info' && 'text-warn',
            )}
          >
            {l.direction === 'out' ? '> ' : ''}
            {l.text}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form
        className="flex gap-2 border-t p-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!line.trim()) return;
          const l = line;
          setLine('');
          void act(() => api.action('console_command', { line: l }));
        }}
      >
        <Input
          aria-label="Console command"
          placeholder={allowed ? '$$, $#, $G, G-code…' : 'Console disabled in this state'}
          className="font-mono"
          value={line}
          disabled={!allowed}
          onChange={(e) => setLine(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={!allowed}>
          Send
        </Button>
      </form>
      <p className="px-2 pb-2 text-[11px] text-muted-foreground">
        Commands other than queries invalidate work offsets and the Z reference. Not available to
        the AI.
      </p>
    </div>
  );
}
