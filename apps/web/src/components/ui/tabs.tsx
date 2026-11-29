import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface TabDef {
  id: string;
  label: ReactNode;
  content: ReactNode;
}

export function Tabs({
  tabs,
  initial,
  className,
}: {
  tabs: TabDef[];
  initial?: string;
  className?: string;
}) {
  const [active, setActive] = useState(initial ?? tabs[0]?.id);
  return (
    <section
      className={cn('flex min-h-0 flex-col overflow-hidden rounded-md border bg-panel', className)}
    >
      <div role="tablist" className="flex h-8 shrink-0 items-stretch border-b bg-panel-header">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={active === t.id}
            onClick={() => setActive(t.id)}
            className={cn(
              'border-r px-3 text-xs font-semibold tracking-wide uppercase text-muted-foreground hover:text-foreground',
              active === t.id && 'bg-panel text-foreground shadow-[inset_0_-2px_0_var(--primary)]',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          hidden={active !== t.id}
          className="min-h-0 flex-1 overflow-auto"
        >
          {active === t.id && t.content}
        </div>
      ))}
    </section>
  );
}
