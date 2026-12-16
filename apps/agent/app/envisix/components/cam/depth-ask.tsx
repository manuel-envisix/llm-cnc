import { useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { NumberField } from '@/envisix/components/cam/number-field';

/**
 * Estlcam asks for a cutting depth when the preview or the program needs one and some objects
 * have none (the yellow ones). The answer becomes the job depth: objects with their own depth keep
 * theirs.
 */
export function DepthAsk({
  initial,
  busy,
  onAnswer,
  onCancel,
}: {
  initial: number;
  busy: boolean;
  onAnswer(depthMm: number): void;
  onCancel(): void;
}) {
  const [depth, setDepth] = useState<number | null>(initial);
  return (
    <div
      role="dialog"
      aria-label="Cutting depth"
      className="pointer-events-auto absolute left-1/2 top-16 z-30 w-[26rem] -translate-x-1/2 space-y-2 rounded-lg border border-line-strong bg-white p-3 text-xs shadow-lg"
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <h3 className="text-sm font-semibold">Cutting depth</h3>
      <p className="text-muted-foreground">
        The yellow objects have no depth yet. They get this one; objects with their own depth keep
        it.
      </p>
      <div className="flex items-center gap-2">
        <NumberField
          aria-label="Cutting depth for the objects without one (mm)"
          value={depth}
          onCommit={setDepth}
          className="w-24 text-right"
        />
        <span>mm</span>
        <Button
          size="sm"
          className="ml-auto"
          disabled={busy || !depth}
          onClick={() => depth && onAnswer(depth)}
        >
          OK
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
