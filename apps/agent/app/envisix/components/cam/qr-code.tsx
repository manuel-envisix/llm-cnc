import { useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { NumberField } from '@/envisix/components/cam/number-field';

export interface QrRequest {
  pngBase64: string;
  style: 'pocket' | 'drill';
  sizeMm: number;
  overlapMm: number;
  invert: boolean;
  xMm: number;
  yMm: number;
  depthMm?: number;
}

/**
 * QR code from a PNG picture of one (Estlcam: the QR function). Pocket joins the dark modules of
 * a row into one pocket each; drill makes a hole per module as wide as the tool. It starts at the
 * clicked point, its lower left corner.
 */
export function QrCode({
  at,
  busy,
  onAdd,
}: {
  at: [number, number] | null;
  busy: boolean;
  onAdd(request: QrRequest): void;
}) {
  const [png, setPng] = useState<{ name: string; base64: string } | null>(null);
  const [style, setStyle] = useState<'pocket' | 'drill'>('pocket');
  const [size, setSize] = useState<number | null>(30);
  const [overlap, setOverlap] = useState<number | null>(0);
  const [invert, setInvert] = useState(false);
  const [depth, setDepth] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      setPng({ name: file.name, base64: url.slice(url.indexOf(',') + 1) });
    };
    reader.onerror = () => setError('The file could not be read');
    reader.readAsDataURL(file);
  };

  return (
    <details className="mt-2 border-t pt-2" role="group" aria-label="QR code">
      <summary className="mb-1 cursor-pointer text-xs font-semibold">QR code from a PNG</summary>
      <div className="grid grid-cols-[auto_1fr] items-center gap-1 text-xs">
        <span>Picture</span>
        <label className="flex items-center gap-2">
          <input
            type="file"
            accept="image/png"
            aria-label="QR code picture"
            className="min-w-0 flex-1 text-xs"
            onChange={(e) => read(e.target.files?.[0])}
          />
        </label>
        <span>Style</span>
        <select
          aria-label="QR code style"
          title="Pocket: the dark modules of a row are one pocket. Drill: a hole per module, as wide as the tool."
          className="h-7 rounded border px-1 text-xs"
          value={style}
          onChange={(e) => setStyle(e.target.value as 'pocket' | 'drill')}
        >
          <option value="pocket">Pocket</option>
          <option value="drill">Drill</option>
        </select>
        {style === 'pocket' ? (
          <>
            <span>Size mm</span>
            <NumberField aria-label="QR code size" value={size} onCommit={setSize} />
          </>
        ) : null}
        <span>Overlap mm</span>
        <NumberField
          aria-label="QR code overlap"
          value={overlap}
          min={0}
          onCommit={setOverlap}
        />
        <span>Depth mm</span>
        <NumberField aria-label="QR code depth" value={depth} placeholder="job depth" onCommit={setDepth} />
        <span>Invert</span>
        <label className="flex items-center gap-1" title="Changes black to white and the other way round">
          <input
            type="checkbox"
            aria-label="Invert the QR code"
            checked={invert}
            onChange={(e) => setInvert(e.target.checked)}
          />
          Cut the light modules
        </label>
        <span>Start</span>
        <span className="font-mono">
          {at ? `X ${at[0].toFixed(1)} Y ${at[1].toFixed(1)}` : 'click on the drawing'}
        </span>
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      <Button
        size="sm"
        className="mt-1"
        disabled={busy || !png || !at || (style === 'pocket' && !size)}
        onClick={() =>
          png &&
          at &&
          onAdd({
            pngBase64: png.base64,
            style,
            sizeMm: size ?? 30,
            overlapMm: overlap ?? 0,
            invert,
            xMm: at[0],
            yMm: at[1],
            ...(depth ? { depthMm: depth } : {}),
          })
        }
      >
        Add QR code
      </Button>
    </details>
  );
}
