import { useState } from 'react';
import { parseMargin, type ZeroMargin } from '@/envisix/components/cam/zero-pick';
import { evalNumber } from '@/envisix/lib/calc';

/**
 * Margin and Center of Estlcam's Zero tool. Enter in the margin field places X0 Y0 so the
 * workpiece edges keep that distance to the outermost toolpath edges; Center centres the
 * workpiece on the toolpaths. X0 Y0 is always the front-left corner of the workpiece.
 */
export function ZeroControls({
  busy,
  onCentre,
  onMargin,
}: {
  busy: boolean;
  onCentre(): void;
  onMargin(margin: ZeroMargin): void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const apply = () => {
    const margin = parseMargin(text, evalNumber);
    if (!margin) {
      setError('Type a distance in mm, or edges with distances such as "R5 F10" or "C 5+25/2+1".');
      return;
    }
    setError(null);
    onMargin(margin);
  };
  return (
    <div className="flex flex-col gap-1 text-xs" data-testid="cam-zero-controls">
      <label
        className="flex items-center gap-1"
        title={
          'Margin (Rand): Enter places X0 Y0 so the left and front workpiece edges keep this distance to the outermost toolpath edges. ' +
          'L, R, F and B set one edge each, for example "R5 F10" for 5 mm to the right edge and 10 mm to the front edge. ' +
          'C measures to the toolpath centre line, for clamps near a short tool: "C 5+25/2+1". The right and back margins follow from the workpiece size.'
        }
      >
        <span className="w-12 text-muted-foreground">Margin</span>
        <input
          data-testid="cam-zero-margin"
          className="h-7 w-24 rounded border bg-white px-1 text-xs"
          placeholder="---"
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply();
          }}
        />
      </label>
      <button
        type="button"
        data-testid="cam-zero-centre"
        className="h-7 rounded-md border bg-white px-2 hover:bg-muted disabled:opacity-50"
        disabled={busy}
        title="Center: places X0 Y0 so all toolpaths sit centred on the workpiece. Touch off the front-left corner of the board."
        onClick={() => {
          setText('');
          setError(null);
          onCentre();
        }}
      >
        Center
      </button>
      {error && (
        <p className="max-w-40 text-[11px] text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
