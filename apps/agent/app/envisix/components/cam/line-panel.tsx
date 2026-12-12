import { Button } from '@/envisix/components/ui/button';
import { cn } from '@/envisix/lib/utils';
import type { Artwork } from '@/envisix/components/artwork/model';
import { fmt } from '@/envisix/components/artwork/cutting-controls';
import { NumberField } from '@/envisix/components/cam/number-field';

/**
 * Properties of the selected open lines (Estlcam: select engraving lines, set their Frästiefe).
 * Empty depth = the job depth.
 */
export function LinePanel({
  data,
  lines,
  busy,
  className,
  onDepth,
  onLeaveOut,
}: {
  data: Artwork;
  lines: readonly number[];
  busy: boolean;
  className?: string;
  onDepth(depthMm: number | null): void;
  onLeaveOut(): void;
}) {
  const info = lines.map((i) => data.openLines?.[i]);
  const depths = new Set(info.map((l) => l?.depthMm ?? null));
  const shared = depths.size === 1 ? [...depths][0]! : null;
  const left = info.filter((l) => l?.mode === 'skip').length;
  return (
    <section className={cn('space-y-1.5 p-2 text-xs', className)} aria-label="Selected lines">
      <p className="font-semibold">
        {lines.length === 1 ? `Open line ${lines[0]! + 1}` : `${lines.length} open lines`}
        {left > 0 && <span className="font-normal text-muted-foreground"> · {left} left out</span>}
      </p>
      <label className="flex items-center gap-2" title="Engraving depth of the selected lines (Estlcam Frästiefe). Empty uses the job depth.">
        <span className="w-20 text-muted-foreground">Depth (mm)</span>
        <NumberField
          className="w-24"
          aria-label="Depth of the selected lines"
          disabled={busy}
          value={shared}
          placeholder={
            depths.size > 1
              ? 'mixed'
              : data.depthMm !== null
                ? `job ${fmt(data.depthMm)}`
                : 'Ask'
          }
          onCommit={onDepth}
        />
      </label>
      <Button size="sm" variant="outline" disabled={busy} onClick={onLeaveOut}>
        Leave out (Delete)
      </Button>
    </section>
  );
}
