import { useState, type ReactNode } from 'react';
import { cn } from '@/envisix/lib/utils';

export interface TabDef {
  id: string;
  label: ReactNode;
  content: ReactNode;
  /** Keep the content mounted while hidden (e.g. the embedded agent chat). */
  keepMounted?: boolean;
  /** Disable the panel scrollbar for content with its own scroll area. */
  scroll?: boolean;
}

export function Tabs({
  tabs,
  initial,
  active: controlled,
  onChange,
  className,
  actions,
}: {
  tabs: TabDef[];
  /** Buttons at the right end of the tab bar (e.g. expand). */
  actions?: ReactNode;
  initial?: string;
  /** Controlled mode: the open tab, e.g. shared with the agent. */
  active?: string;
  onChange?: (id: string) => void;
  className?: string;
}) {
  const [uncontrolled, setUncontrolled] = useState(initial ?? tabs[0]?.id);
  const active = controlled ?? uncontrolled;
  const select = (id: string) => {
    if (controlled === undefined) setUncontrolled(id);
    onChange?.(id);
  };
  return (
    <section
      className={cn('flex min-h-0 flex-col overflow-hidden rounded-md border bg-panel', className)}
    >
      <div
        role="tablist"
        className="flex h-8 shrink-0 items-stretch overflow-x-auto overflow-y-hidden border-b bg-panel-header [scrollbar-width:none]"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={active === t.id}
            onClick={() => select(t.id)}
            className={cn(
              'shrink-0 border-r px-2 text-[11px] font-semibold tracking-wide whitespace-nowrap uppercase text-muted-foreground hover:text-foreground',
              active === t.id && 'bg-panel text-foreground shadow-[inset_0_-2px_0_var(--primary)]',
            )}
          >
            {t.label}
          </button>
        ))}
        {actions && (
          <div className="sticky right-0 ml-auto flex shrink-0 items-center gap-0.5 border-l bg-panel-header px-1">
            {actions}
          </div>
        )}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          hidden={active !== t.id}
          className={cn(
            'min-h-0 flex-1',
            t.scroll === false ? 'overflow-hidden' : 'overflow-y-auto [scrollbar-gutter:stable]',
          )}
        >
          {(active === t.id || t.keepMounted) && t.content}
        </div>
      ))}
    </section>
  );
}
