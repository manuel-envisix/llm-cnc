import { APP_NAME } from '@envisix/shared';
import type { ServerStatus } from '@/lib/health';
import { cn } from '@/lib/utils';

function Indicator({ tone, label }: { tone: 'ok' | 'warn' | 'danger' | 'muted'; label: string }) {
  const dot = {
    ok: 'bg-ok',
    warn: 'bg-warn',
    danger: 'bg-danger',
    muted: 'bg-muted-foreground',
  }[tone];
  return (
    <span className="flex items-center gap-1.5 text-xs">
      <span aria-hidden className={cn('size-2 rounded-full', dot)} />
      {label}
    </span>
  );
}

export function StatusBar({ server }: { server: ServerStatus }) {
  const mode = server.kind === 'online' ? server.health.mode : undefined;

  return (
    <header className="flex h-11 shrink-0 items-center gap-4 border-b bg-panel px-4">
      <span className="font-semibold tracking-tight">{APP_NAME}</span>

      <span
        data-testid="mode-badge"
        className={cn(
          'rounded px-2 py-0.5 font-mono text-xs font-semibold tracking-wider',
          mode === 'simulation' && 'bg-sim/15 text-sim ring-1 ring-sim/40',
          mode === 'hardware' && 'bg-danger/15 text-danger ring-1 ring-danger/50',
          mode === undefined && 'bg-muted text-muted-foreground',
        )}
      >
        {mode === undefined ? 'MODE UNKNOWN' : mode.toUpperCase()}
      </span>

      <div className="flex items-center gap-4" data-testid="server-status">
        {server.kind === 'loading' && <Indicator tone="muted" label="Server: connecting…" />}
        {server.kind === 'online' && (
          <Indicator tone="ok" label={`Server: online (v${server.health.version})`} />
        )}
        {server.kind === 'offline' && (
          <Indicator tone="danger" label={`Server: offline — ${server.error}`} />
        )}
        <Indicator tone="muted" label="Machine: DISCONNECTED" />
      </div>

      <span className="ml-auto text-xs text-muted-foreground">
        Software controls are not an emergency stop.
      </span>
    </header>
  );
}
