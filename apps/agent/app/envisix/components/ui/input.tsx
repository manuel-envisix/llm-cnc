import type { ComponentProps } from 'react';
import { cn } from '@/envisix/lib/utils';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-8 w-full rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export function Select({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export function Label({ className, ...props }: ComponentProps<'label'>) {
  return <label className={cn('text-xs text-muted-foreground', className)} {...props} />;
}

export function Badge({
  tone = 'muted',
  className,
  ...props
}: ComponentProps<'span'> & { tone?: 'ok' | 'warn' | 'danger' | 'muted' | 'sim' | 'primary' }) {
  const tones = {
    ok: 'bg-ok/15 text-ok ring-ok/40',
    warn: 'bg-warn/15 text-warn ring-warn/40',
    danger: 'bg-danger/15 text-danger ring-danger/40',
    muted: 'bg-muted text-muted-foreground ring-border',
    sim: 'bg-sim/15 text-sim ring-sim/40',
    primary: 'bg-primary/15 text-primary ring-primary/40',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ring-1',
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
