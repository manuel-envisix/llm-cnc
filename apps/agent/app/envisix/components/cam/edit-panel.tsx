import {
  ClipboardPaste,
  Copy,
  Group,
  Grid3x3,
  Lightbulb,
  Lock,
  LockOpen,
  PenLine,
  Redo2,
  Square,
  Undo2,
  Ungroup,
  X,
  type LucideIcon,
} from 'lucide-react';
import { NumberField } from '@/envisix/components/cam/number-field';
import { cn } from '@/envisix/lib/utils';

export interface WorkArea {
  widthMm: number;
  depthMm: number;
}

function Command({
  icon: Icon,
  label,
  hint,
  disabled,
  planned,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
  disabled?: boolean;
  planned?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label}. ${hint}${planned ? ' Planned.' : ''}`}
      disabled={disabled || planned}
      onClick={onClick}
      className={cn(
        'flex size-9 items-center justify-center rounded-md border border-line-strong bg-gradient-to-b from-white to-[oklch(0.95_0_0)] shadow-sm',
        'hover:border-[oklch(0.55_0.17_255)] disabled:opacity-40 disabled:shadow-none',
      )}
    >
      <Icon className="size-5 text-[oklch(0.55_0.17_255)]" aria-hidden />
    </button>
  );
}

/**
 * Bottom-left panel (Estlcam's edit bar): grid, work area, and the commands for the selection
 * and the history.
 */
export function EditPanel({
  grid,
  onGrid,
  workArea,
  onWorkArea,
  selected,
  busy,
  canUndo,
  canRedo,
  onCopy,
  canPaste,
  onPaste,
  canGroup,
  canUngroup,
  onGroup,
  onUngroup,
  onDelete,
  onSuggest,
  onLock,
  canUnlock,
  onUnlockAll,
  canTrace,
  onTrace,
  onUndo,
  onRedo,
}: {
  /** Spacing X and Y in mm; 0 in either is off. */
  grid: [number, number];
  onGrid(mm: [number, number]): void;
  workArea: WorkArea | null;
  onWorkArea(area: WorkArea): void;
  selected: number;
  busy: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onCopy(): void;
  canPaste: boolean;
  onPaste(): void;
  canGroup: boolean;
  canUngroup: boolean;
  onGroup(): void;
  onUngroup(): void;
  onDelete(): void;
  onSuggest(): void;
  onLock(): void;
  canUnlock: boolean;
  onUnlockAll(): void;
  /** Toolpath to drawing: needs selected objects with an operation. */
  canTrace: boolean;
  onTrace(): void;
  onUndo(): void;
  onRedo(): void;
}) {
  return (
    <section
      aria-label="Edit"
      className="pointer-events-auto space-y-1.5 rounded-lg border border-line-strong bg-[oklch(0.92_0.003_250)] p-1.5 shadow-sm"
    >
      <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-1 text-xs">
        <Grid3x3 className="size-4 text-muted-foreground" aria-label="Grid" />
        {([0, 1] as const).map((axis) => (
          <NumberField
            key={axis}
            aria-label={`Grid spacing ${axis ? 'Y' : 'X'} (mm, 0 = off)`}
            title="Grid spacing X and Y in mm (Raster), through the job's X0 Y0. Points, manual contours and moves snap to it where no drawing point is near. 0 in either field turns it off."
            value={grid[axis]}
            min={0}
            onCommit={(v) => onGrid(axis ? [grid[0], v ?? 0] : [v ?? 0, grid[1]])}
            className="h-6 bg-white"
          />
        ))}
        <Square className="size-4 text-muted-foreground" aria-label="Work area" />
        {(['widthMm', 'depthMm'] as const).map((k) => (
          <NumberField
            key={k}
            aria-label={k === 'widthMm' ? 'Work area width (mm)' : 'Work area depth (mm)'}
            title="Workpiece size X × Y in mm (Arbeitsbereich). The same as on the Tools page."
            value={workArea?.[k] ?? null}
            disabled={!workArea || busy}
            onCommit={(v) => v && workArea && onWorkArea({ ...workArea, [k]: v })}
            className="h-6 bg-white"
          />
        ))}
      </div>
      <div className="flex gap-1">
        <Command
          icon={Copy}
          label="Copy"
          hint="Copy the selected objects (Kopieren); Paste then places them."
          disabled={busy || selected === 0}
          onClick={onCopy}
        />
        <Command
          icon={ClipboardPaste}
          label="Paste"
          hint="Paste the copied objects (Einfügen): Stamp opens with them, every click puts a copy there."
          disabled={busy || !canPaste}
          onClick={onPaste}
        />
        <Command
          icon={X}
          label="Delete"
          hint="Remove the operation of the selected objects; the contours stay (Löschen, Delete)."
          disabled={busy || selected === 0}
          onClick={onDelete}
        />
        <Command
          icon={Group}
          label="Group"
          hint="Group the selected objects (Gruppieren): a click on one then selects them all, Ctrl+click one inside the group."
          disabled={busy || !canGroup}
          onClick={onGroup}
        />
        <Command
          icon={Ungroup}
          label="Ungroup"
          hint="Dissolve the groups of the selected objects (Gruppierung aufheben)."
          disabled={busy || !canUngroup}
          onClick={onUngroup}
        />
        <Command
          icon={Lock}
          label="Lock"
          hint="Lock the selected objects (Sperren): they turn pale and selection and edits leave them alone. They are still cut."
          disabled={busy || selected === 0}
          onClick={onLock}
        />
        <Command
          icon={LockOpen}
          label="Unlock all"
          hint="Unlock every locked object and line (Alle entsperren)."
          disabled={busy || !canUnlock}
          onClick={onUnlockAll}
        />
        <Command
          icon={PenLine}
          label="Toolpath to drawing"
          hint="The contour toolpaths of the selected objects become drawn contours without an operation, and the objects are switched off (Werkzeugbahn zu Zeichnung). For an outline at a set distance, use a tool twice as wide as the distance."
          disabled={busy || !canTrace}
          onClick={onTrace}
        />
        <Command
          icon={Lightbulb}
          label="Suggested operations"
          hint="Give every contour the suggested operation (Automatik)."
          disabled={busy}
          onClick={onSuggest}
        />
        <Command
          icon={Undo2}
          label="Undo"
          hint="Undo (Backspace or Ctrl+Z)."
          disabled={busy || !canUndo}
          onClick={onUndo}
        />
        <Command
          icon={Redo2}
          label="Redo"
          hint="Redo (Ctrl+Backspace or Ctrl+Y)."
          disabled={busy || !canRedo}
          onClick={onRedo}
        />
      </div>
    </section>
  );
}
