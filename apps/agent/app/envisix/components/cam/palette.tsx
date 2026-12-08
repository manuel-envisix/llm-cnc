import { cn } from '@/envisix/lib/utils';
import {
  PALETTE,
  PALETTE_GROUPS,
  tooltip,
  type PaletteId,
  type PaletteTool,
} from '@/envisix/components/cam/operations';

/**
 * Left tool column: pick an operation, then click contours. Planned tools show disabled in their
 * place. `active` is the click tool; `toggled` the overlays and panels that are on.
 */
export function Palette({
  active,
  toggled,
  disabled,
  onPick,
}: {
  active: PaletteId;
  toggled: ReadonlySet<PaletteId>;
  /** Tools that are ready but not usable right now, with the reason. */
  disabled: Partial<Record<PaletteId, string>>;
  onPick(tool: PaletteTool): void;
}) {
  return (
    <nav
      aria-label="CAM tools"
      className="flex w-[11rem] shrink-0 flex-col gap-2 overflow-y-auto border-r bg-sunken p-1.5"
    >
      {PALETTE_GROUPS.map((g) => (
        <section key={g.id} aria-label={g.label}>
          <h4 className="px-0.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {g.label}
          </h4>
          <div className="grid grid-cols-3 gap-1">
            {PALETTE.filter((t) => t.group === g.id).map((t) => {
              const Icon = t.icon;
              const reason = disabled[t.id];
              const on = t.id === active || toggled.has(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`cam-tool-${t.id}`}
                  aria-pressed={t.kind === 'action' ? undefined : on}
                  disabled={t.status === 'planned' || Boolean(reason)}
                  title={reason ? `${tooltip(t)} ${reason}` : tooltip(t)}
                  onClick={() => onPick(t)}
                  className={cn(
                    'relative flex h-12 flex-col items-center justify-center gap-0.5 rounded-md border px-0.5 text-center text-[10px] leading-tight transition-colors',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    on
                      ? 'border-teal-ink bg-mint text-ink'
                      : 'border-transparent bg-panel hover:border-line-strong',
                    t.status === 'planned' && 'opacity-40',
                    reason && 'opacity-55',
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="line-clamp-2">{t.label}</span>
                  {t.hotkey && (
                    <kbd className="absolute right-0.5 top-0.5 font-mono text-[9px] text-muted-foreground">
                      {t.hotkey}
                    </kbd>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </nav>
  );
}
