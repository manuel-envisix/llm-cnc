import { MODE_LABEL, type Mode, type Shape } from '@/envisix/components/artwork/model';

/** Material colours: groove / cleared material, V-carve (deepest), skipped shapes. */
export const WOOD_CUT = 'oklch(0.48 0.08 60)';
export const WOOD_DEEP = 'oklch(0.3 0.05 55)';
export const SKIP = 'oklch(0.55 0.02 60)';
export const HIGHLIGHT = 'oklch(0.62 0.17 250)';
/** Cut-out parts: the piece itself and the slot through the stock around it. */
export const PART = 'oklch(0.93 0.05 85)';
export const THROUGH_CUT = 'oklch(0.25 0.02 60)';

/** Fill patterns: pocket = hatched (cleared area), V-carve = dark with a V-groove pattern. */
export function ModePatterns({ size }: { size: number }) {
  return (
    <defs>
      <pattern
        id="art-pocket"
        width={size}
        height={size}
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width={size} height={size} fill={WOOD_CUT} />
        <line
          x1={0}
          y1={0}
          x2={0}
          y2={size}
          stroke="oklch(0.62 0.07 65)"
          strokeWidth={size * 0.35}
        />
      </pattern>
      <pattern id="art-vcarve" width={size * 1.4} height={size} patternUnits="userSpaceOnUse">
        <rect width={size * 1.4} height={size} fill={WOOD_DEEP} />
        <path
          d={`M0,0 L${size * 0.7},${size} L${size * 1.4},0`}
          fill="none"
          stroke="oklch(0.45 0.06 58)"
          strokeWidth={size * 0.12}
        />
      </pattern>
    </defs>
  );
}

export function Swatch({ mode }: { mode: Mode }) {
  return (
    <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden className="shrink-0 rounded-sm">
      <rect width="22" height="12" fill="oklch(0.86 0.06 75)" />
      {mode === 'outline' && (
        <rect x="3" y="2" width="16" height="8" fill="none" stroke={WOOD_CUT} strokeWidth="2.5" />
      )}
      {mode === 'pocket' && <rect x="3" y="2" width="16" height="8" fill="url(#art-pocket)" />}
      {mode === 'vcarve' && <rect x="3" y="2" width="16" height="8" fill="url(#art-vcarve)" />}
      {mode === 'drill' && <circle cx="11" cy="6" r="3" fill={WOOD_DEEP} />}
      {mode === 'circle-pocket' && <circle cx="11" cy="6" r="4.5" fill="url(#art-pocket)" />}
      {mode === 'skip' && (
        <rect x="3" y="2" width="16" height="8" fill="none" stroke={SKIP} strokeDasharray="2 1.5" />
      )}
      {(mode === 'part' || mode === 'part-open') && (
        <>
          <rect
            x="3"
            y="2"
            width="16"
            height="8"
            fill={PART}
            stroke={THROUGH_CUT}
            strokeWidth="1.5"
          />
          <circle
            cx="11"
            cy="6"
            r="2"
            fill={mode === 'part' ? 'url(#art-pocket)' : 'none'}
            stroke={THROUGH_CUT}
            strokeWidth="1"
          />
        </>
      )}
      {mode === 'cutout' && (
        <rect
          x="3"
          y="2"
          width="16"
          height="8"
          fill={THROUGH_CUT}
          stroke={THROUGH_CUT}
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

export function ShapePath({
  shape,
  groove,
  highlighted,
  onClick,
  onHover,
}: {
  shape: Shape;
  groove: number;
  highlighted: boolean;
  onClick(): void;
  onHover(on: boolean): void;
}) {
  // A copy has no outlines until the full geometry is fetched again.
  if (!shape.loops[0]) return null;
  const d = shape.loops.map((loop) => `M${loop.map(([x, y]) => `${x},${y}`).join('L')}Z`).join('');
  // Transparent fill still catches clicks inside outline and skipped shapes.
  const fill =
    shape.mode === 'pocket' || shape.mode === 'circle-pocket'
      ? 'url(#art-pocket)'
      : shape.mode === 'vcarve'
        ? 'url(#art-vcarve)'
        : shape.mode === 'drill'
          ? WOOD_DEEP
          : shape.mode === 'part' || shape.mode === 'part-open'
          ? PART
          : shape.mode === 'cutout'
            ? THROUGH_CUT
            : 'transparent';
  const part = shape.mode === 'part' || shape.mode === 'part-open';
  const holes = shape.loops.slice(1);
  return (
    <g
      className="cursor-pointer"
      onClick={onClick}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <title>{`${shape.label}: ${MODE_LABEL[shape.mode]} (click to change)`}</title>
      {shape.mode === 'outline' && (
        <path d={d} fill="none" stroke={WOOD_CUT} strokeWidth={groove} strokeLinejoin="round" />
      )}
      {(part || shape.mode === 'cutout') && (
        // The slot the tool cuts through the stock, along the edge.
        <path
          d={`M${shape.loops[0]!.map(([x, y]) => `${x},${y}`).join('L')}Z`}
          fill="none"
          stroke={THROUGH_CUT}
          strokeWidth={groove}
          strokeLinejoin="round"
        />
      )}
      {part &&
        holes.map((loop, i) => (
          <path
            key={i}
            d={`M${loop.map(([x, y]) => `${x},${y}`).join('L')}Z`}
            fill={shape.mode === 'part' ? 'url(#art-pocket)' : 'none'}
            stroke={THROUGH_CUT}
            strokeWidth={shape.mode === 'part' ? 0.35 : groove}
          />
        ))}
      <path
        d={d}
        fillRule="evenodd"
        fill={fill}
        opacity={shape.mode === 'skip' && !highlighted ? 0.6 : 1}
        stroke={highlighted ? HIGHLIGHT : shape.mode === 'skip' ? SKIP : 'none'}
        strokeWidth={highlighted ? 0.8 : 0.35}
        strokeDasharray={shape.mode === 'skip' ? '1.2 0.8' : undefined}
      />
    </g>
  );
}

