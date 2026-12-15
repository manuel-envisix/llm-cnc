import { X } from 'lucide-react';
import { Button } from '@/envisix/components/ui/button';
import { NumberField } from '@/envisix/components/cam/number-field';
import { cn } from '@/envisix/lib/utils';

const FAR = -100_000;

/**
 * Move panel as in Estlcam: moves the selection by X and Y or turns it about its centre by the
 * typed values (applied on Enter, the fields go back to 0). The green frame on the drawing does
 * the same with the mouse; "Align to grid" sets its steps.
 */
export function MovePanel({
  className,
  count,
  busy,
  alignGrid,
  onAlignGrid,
  onMove,
  onTurn,
  onClose,
}: {
  className?: string;
  count: number;
  busy: boolean;
  alignGrid: boolean;
  onAlignGrid(on: boolean): void;
  onMove(delta: [number, number]): void;
  onTurn(deg: number): void;
  onClose(): void;
}) {
  const off = busy || count === 0;
  return (
    <section className={cn(className, 'p-2 text-xs')} aria-label="Move, turn, copy">
      <div className="mb-1 flex items-center">
        <h3 className="flex-1 font-semibold">Move (Schieben)</h3>
        <Button size="sm" variant="ghost" className="h-6 px-1" onClick={onClose} aria-label="Close">
          <X className="size-3.5" />
        </Button>
      </div>
      {count === 0 ? (
        <p className="text-muted-foreground">Select objects first (Select tool).</p>
      ) : (
        <p className="mb-1 text-muted-foreground">
          Drag the cross or an object to move, a border to move along one axis, a corner circle to
          turn.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">X</span>
        <NumberField
          aria-label="Move X (mm)"
          value={0}
          min={FAR}
          disabled={off}
          onCommit={(v) => v && onMove([v, 0])}
          className="h-6 w-16 bg-white"
        />
        <span className="text-muted-foreground">Y</span>
        <NumberField
          aria-label="Move Y (mm)"
          value={0}
          min={FAR}
          disabled={off}
          onCommit={(v) => v && onMove([0, v])}
          className="h-6 w-16 bg-white"
        />
        <span className="text-muted-foreground">mm · Turn</span>
        <NumberField
          aria-label="Turn (degrees)"
          title="Turns the selection about its centre, counter-clockwise for positive angles."
          value={0}
          min={FAR}
          disabled={off}
          onCommit={(v) => v && onTurn(v)}
          className="h-6 w-16 bg-white"
        />
        <span className="text-muted-foreground">°</span>
        <label
          className="flex items-center gap-1"
          title="Dragging moves in grid steps (1 mm without a grid) and turns in 15° steps."
        >
          <input
            type="checkbox"
            checked={alignGrid}
            onChange={(e) => onAlignGrid(e.target.checked)}
          />
          Align to grid
        </label>
      </div>
    </section>
  );
}
