import type { ReactNode } from 'react';
import { cn } from '@/envisix/lib/utils';
import {
  MAIN_TOOLS,
  flyout,
  tooltip,
  type PaletteId,
  type PaletteTool,
} from '@/envisix/components/cam/operations';

/** Height of a main tile plus the gap, in rem: the flyout starts level with its main tool. */
const ROW_REM = 3.75;

/** One palette tile: blue icon on white, pressed dark with a red icon (as in Estlcam). */
export function Tile({
  tool,
  on,
  reason,
  size = 'md',
  onPick,
}: {
  tool: PaletteTool;
  on: boolean;
  reason?: string | undefined;
  size?: 'md' | 'sm';
  onPick(tool: PaletteTool): void;
}) {
  const Icon = tool.icon;
  return (
    <button
      type="button"
      data-testid={`cam-tool-${tool.id}`}
      aria-pressed={tool.kind === 'apply' ? undefined : on}
      disabled={tool.status === 'planned' || Boolean(reason)}
      title={reason ? `${tooltip(tool)} ${reason}` : tooltip(tool)}
      onClick={() => onPick(tool)}
      className={cn(
        'relative flex flex-col items-center justify-center gap-0.5 rounded-md border text-center leading-tight shadow-sm transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        size === 'md' ? 'h-14 w-[4.5rem] text-[11px]' : 'h-12 w-16 text-[10px]',
        on
          ? 'border-[oklch(0.35_0.01_250)] bg-[oklch(0.45_0.01_250)] text-white'
          : 'border-line-strong bg-gradient-to-b from-white to-[oklch(0.95_0_0)] text-ink hover:border-[oklch(0.55_0.17_255)]',
        (tool.status === 'planned' || reason) && 'opacity-40 shadow-none',
      )}
    >
      <Icon
        className={cn(
          'shrink-0',
          size === 'md' ? 'size-6' : 'size-5',
          on ? 'text-[oklch(0.68_0.21_25)]' : 'text-[oklch(0.55_0.17_255)]',
        )}
        aria-hidden
      />
      <span className="line-clamp-2 px-0.5">{tool.label}</span>
      {tool.hotkey && (
        <kbd
          className={cn(
            'absolute right-0.5 top-0 font-mono text-[9px]',
            on ? 'text-white/70' : 'text-muted-foreground',
          )}
        >
          {tool.hotkey}
        </kbd>
      )}
    </button>
  );
}

function Column({ children, offset = 0 }: { children: ReactNode; offset?: number }) {
  return (
    <div
      className="pointer-events-auto flex flex-col gap-1 self-start rounded-lg border border-line-strong bg-[oklch(0.92_0.003_250)] p-1 shadow-sm"
      style={{ marginTop: `${offset}rem` }}
    >
      {children}
    </div>
  );
}

/**
 * Left tool palette: the main column and, next to it, the flyout of the open main tool (and for
 * Select a second column with the selection filters), as in Estlcam.
 */
export function Palette({
  mainId,
  activeId,
  filter,
  toggled,
  disabled,
  aside,
  onPick,
}: {
  mainId: PaletteId;
  activeId: PaletteId;
  filter: PaletteId;
  toggled: ReadonlySet<PaletteId>;
  /** Tools that are ready but not usable right now, with the reason. */
  disabled: Partial<Record<PaletteId, string>>;
  /** Fields next to the flyout of the open main tool (Zero: Margin and Center). */
  aside?: ReactNode;
  onPick(tool: PaletteTool): void;
}) {
  const first = flyout(mainId, 1);
  // While Stamp or Ref is active its point column takes the place of the selection filters
  // (Estlcam).
  const owner = (['stamp', 'ref', 'tile'] as const).find(
    (id) => activeId === id || activeId.startsWith(`${id}-`),
  );
  const second = flyout(mainId, 2).filter((t) => t.pointsOf === owner);
  const offset = Math.max(0, MAIN_TOOLS.findIndex((t) => t.id === mainId)) * ROW_REM;
  const on = (t: PaletteTool) =>
    t.kind === 'filter'
      ? t.id === filter
      : t.id === activeId ||
        toggled.has(t.id) ||
        (t.id === owner && activeId !== t.id) ||
        (t.id === `${owner}-auto` && activeId === owner);
  return (
    // The nav stretches with the panel below it; only the columns take clicks, the rest is drawing.
    <nav aria-label="CAM tools" className="pointer-events-none flex items-start gap-1">
      <Column>
        {MAIN_TOOLS.map((t) => (
          <Tile
            key={t.id}
            tool={t}
            on={t.id === mainId || toggled.has(t.id)}
            reason={disabled[t.id]}
            onPick={onPick}
          />
        ))}
      </Column>
      {first.length > 0 && (
        <Column offset={offset}>
          {first.map((t) => (
            <Tile key={t.id} tool={t} size="sm" on={on(t)} reason={disabled[t.id]} onPick={onPick} />
          ))}
        </Column>
      )}
      {second.length > 0 && (
        <Column offset={offset + 0.5}>
          {second.map((t) => (
            <Tile key={t.id} tool={t} size="sm" on={on(t)} reason={disabled[t.id]} onPick={onPick} />
          ))}
        </Column>
      )}
      {aside && <Column offset={offset}>{aside}</Column>}
    </nav>
  );
}
