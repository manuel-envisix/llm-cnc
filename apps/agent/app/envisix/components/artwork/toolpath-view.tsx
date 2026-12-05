import { useEffect, useState } from 'react';
import { api } from '@/envisix/lib/api';
import type { Preview } from '@/envisix/lib/types';

/** Spacing of the direction arrows along cutting moves, in millimetres. */
const ARROW_EVERY_MM = 12;

interface Drawn {
  feed: string;
  rapid: string;
  arrows: string;
}

/** Turns preview segments (stride 8: kind, from xyz, to xyz, line) into SVG path data. */
export function toolpathPaths(
  segments: number[],
  stride: number,
  origin: [number, number],
  arrowSize: number,
): Drawn {
  const feed: string[] = [];
  const rapid: string[] = [];
  const arrows: string[] = [];
  let carry = 0;
  for (let i = 0; i + stride <= segments.length; i += stride) {
    const kind = segments[i]!;
    const x1 = segments[i + 1]! - origin[0];
    const y1 = segments[i + 2]! - origin[1];
    const z1 = segments[i + 3]!;
    const x2 = segments[i + 4]! - origin[0];
    const y2 = segments[i + 5]! - origin[1];
    const z2 = segments[i + 6]!;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 1e-6) continue;
    const path = `M${x1.toFixed(2)},${y1.toFixed(2)}L${x2.toFixed(2)},${y2.toFixed(2)}`;
    if (kind === 0) {
      // Rapids above the work only: the lift moves between cuts.
      if (z1 >= 0 && z2 >= 0) rapid.push(path);
      continue;
    }
    feed.push(path);
    if (z1 > 0 && z2 > 0) continue;
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    let at = ARROW_EVERY_MM - carry;
    while (at <= len) {
      const cx = x1 + ux * at;
      const cy = y1 + uy * at;
      const a = arrowSize;
      arrows.push(
        `M${(cx - ux * a - uy * a * 0.6).toFixed(2)},${(cy - uy * a + ux * a * 0.6).toFixed(2)}` +
          `L${cx.toFixed(2)},${cy.toFixed(2)}` +
          `L${(cx - ux * a + uy * a * 0.6).toFixed(2)},${(cy - uy * a - ux * a * 0.6).toFixed(2)}`,
      );
      at += ARROW_EVERY_MM;
    }
    carry = (carry + len) % ARROW_EVERY_MM;
  }
  return { feed: feed.join(''), rapid: rapid.join(''), arrows: arrows.join('') };
}

/** Loads the preview of a job revision; null while there is none. */
export function useToolpath(revisionId: string | null, enabled: boolean, version: unknown) {
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => {
    if (!enabled || !revisionId) {
      setPreview(null);
      return;
    }
    let live = true;
    api
      .action<Preview>('get_job_preview', { revisionId, includeSegments: true })
      .then((p) => live && setPreview(p))
      .catch(() => live && setPreview(null));
    return () => {
      live = false;
    };
  }, [revisionId, enabled, version]);
  return preview;
}

/** Toolpath overlay in drawing coordinates (Y up, inside the flipped group). */
export function ToolpathLayer({
  preview,
  origin,
  groove,
}: {
  preview: Preview;
  origin: [number, number];
  groove: number;
}) {
  const d = toolpathPaths(preview.segments, preview.segmentStride, origin, Math.max(1, groove));
  return (
    <g aria-label="Toolpath" pointerEvents="none" fill="none" strokeLinejoin="round">
      <path
        d={d.rapid}
        stroke="oklch(0.55 0.15 25)"
        strokeWidth={0.2}
        strokeDasharray="1 1"
        opacity={0.7}
      />
      <path d={d.feed} stroke="oklch(0.45 0.16 255)" strokeWidth={0.3} />
      <path d={d.arrows} stroke="oklch(0.3 0.12 255)" strokeWidth={0.3} />
    </g>
  );
}
