import { cuttingData } from '@envisix/shared';
import { Wrench } from 'lucide-react';
import { useNavigate } from 'react-router';
import { fmt } from '@/envisix/components/artwork/cutting-controls';
import type { Artwork } from '@/envisix/components/artwork/model';
import type { Tool } from '@/envisix/lib/types';

/**
 * Top row with the tool the job uses and its cutting data for the workpiece material, like the
 * tool row above Estlcam's drawing. Job overrides (Job panel) are marked with "job".
 */
export function ToolRow({
  artwork,
  tool,
  material,
}: {
  artwork: Artwork;
  tool: Tool | null;
  material: string | null;
}) {
  const navigate = useNavigate();
  const base = tool ? cuttingData(tool, material) : null;
  const vbit = artwork.tool.type === 'v-bit';
  const cell = (label: string, estlcam: string, value: string, own = false) => (
    <div className="flex flex-col px-2" title={`${label} (${estlcam})`}>
      <span className="text-[10px] text-muted-foreground">
        {label}
        {own && <span className="ml-1 rounded bg-mint px-1 text-teal-ink">job</span>}
      </span>
      <span className="font-mono text-xs">{value}</span>
    </div>
  );
  const feed = artwork.feedRateMmPerMin ?? base?.feedRateMmPerMin ?? null;
  const pass = artwork.depthPerPassMm ?? base?.depthPerPassMm ?? null;
  return (
    <div
      className="flex min-h-11 items-center divide-x overflow-x-auto border-b bg-panel py-1 text-xs"
      aria-label="Tool"
      data-testid="cam-tool-row"
    >
      <button
        type="button"
        className="flex items-center gap-1.5 px-2 font-medium hover:text-teal-ink"
        onClick={() => navigate('/workshop')}
        title="Change the installed tool or its cutting data (Tools)"
      >
        <Wrench className="size-4" />
        <span className="max-w-44 truncate">{tool?.name ?? 'No tool installed'}</span>
      </button>
      {cell('Ø', 'Durchmesser', `${fmt(artwork.tool.diameterMm)} mm`)}
      {vbit && cell('Angle', 'Winkel', `${fmt(artwork.tool.angleDeg ?? 0)}°`)}
      {vbit && cell('Tip', 'Spitze', `${fmt(artwork.tool.tipDiameterMm ?? 0)} mm`)}
      {cell('Depth/pass', 'Zustellung', pass !== null ? `${fmt(pass)} mm` : '—', artwork.depthPerPassMm != null)}
      {cell('Feed XY', 'Fxy', feed !== null ? `${feed} mm/min` : '—', artwork.feedRateMmPerMin != null)}
      {cell('Plunge', 'Fz', base?.plungeRateMmPerMin ? `${base.plungeRateMmPerMin} mm/min` : '—')}
      {cell('Spindle', 'S', base?.spindleRpm ? `${base.spindleRpm} rpm` : '—')}
      {cell(
        'Material',
        'Parametersatz',
        material ? (base?.material ? material : `${material} (tool defaults)`) : 'not set',
      )}
    </div>
  );
}
