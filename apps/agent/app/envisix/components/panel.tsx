import type { ReactNode } from 'react';
import { cn } from '@/envisix/lib/utils';

type PanelProps = {
  title: string;
  /** Roadmap phase in which this panel becomes functional; shown as a badge. */
  phase?: number;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
};

export function Panel({ title, phase, actions, className, children }: PanelProps) {
  return (
    <section
      aria-label={title}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border bg-panel',
        className,
      )}
    >
      <header className="flex h-8 shrink-0 items-center gap-2 border-b bg-panel-header px-3">
        <h2 className="text-xs font-semibold tracking-wide uppercase text-muted-foreground">
          {title}
        </h2>
        {phase !== undefined && (
          <span className="rounded border px-1 font-mono text-[10px] text-muted-foreground">
            Phase {phase}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">{actions}</div>
      </header>
      {/* Stable gutter: content does not jump sideways when a scrollbar appears. */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-sm [scrollbar-gutter:stable]">
        {children}
      </div>
    </section>
  );
}

export function Placeholder({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}
