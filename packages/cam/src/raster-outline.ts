import { isoContours, signedArea, simplifyClosed, type Pt } from './contour.ts';

/**
 * Converts a flat-background logo, lettering or line drawing into closed SVG outline polygons.
 *
 * 1. The background colour is taken from the image corners (or transparency).
 * 2. Every pixel gets a coverage value 0…1 from its colour distance to the background, relative to
 *    the strongest contrast in the image, so anti-aliased edges are partially covered.
 * 3. Marching squares on that field at 0.5 gives sub-pixel contours (no pixel staircases, thin
 *    gaps between shapes survive).
 * 4. Each contour is simplified (Ramer–Douglas–Peucker) to keep the G-code small.
 *
 * Coordinates are in source pixels; the SVG is scaled to the requested width by the CAM.
 */
export function traceRasterOutline(width: number, height: number, rgba: Uint8Array) {
  if (rgba.length !== width * height * 4)
    throw new Error('Image dimensions do not match its pixels');
  const coverage = coverageField(width, height, rgba);
  // Padded grid point (i, j) is the centre of source pixel (i - 1, j - 1).
  const loops = isoContours(coverage, width + 2, height + 2, 0.5)
    .map((loop) => loop.map(([x, y]): Pt => [x - 0.5, y - 0.5]))
    .map((loop) => simplifyClosed(loop, TOLERANCE_PX))
    .filter((loop) => loop.length >= 3 && Math.abs(signedArea(loop)) >= MIN_AREA_PX);

  if (!loops.length) {
    throw new Error(
      'No engraving outline found. Use a high-contrast logo with a plain background.',
    );
  }
  const pointCount = loops.reduce((n, l) => n + l.length, 0);
  if (loops.length > MAX_LOOPS || pointCount > MAX_POINTS) {
    throw new Error('The image has too much detail. Use a logo or high-contrast line drawing.');
  }
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const loop of loops) {
    for (const [x, y] of loop) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  const polygons = loops.map(
    (loop) =>
      `<polygon points="${loop.map(([x, y]) => `${round(x - minX)},${round(y - minY)}`).join(' ')}"/>`,
  );
  return { svg: `<svg>${polygons.join('')}</svg>`, width: maxX - minX, height: maxY - minY };
}

const TOLERANCE_PX = 0.35;
const MIN_AREA_PX = 4;
const MAX_LOOPS = 600;
const MAX_POINTS = 30_000;
const round = (v: number) => Math.round(v * 100) / 100;

/** Coverage per pixel in a field padded by one background pixel on every side. */
function coverageField(width: number, height: number, rgba: Uint8Array): Float32Array {
  const corners = [0, (width - 1) * 4, (height - 1) * width * 4, rgba.length - 4];
  const transparentBackground = corners.filter((index) => rgba[index + 3]! < 128).length >= 3;
  // Median-ish background colour: average of the two middle corner values per channel.
  const background = [0, 1, 2].map((channel) =>
    corners
      .map((index) => rgba[index + channel]!)
      .sort((a, b) => a - b)
      .slice(1, 3)
      .reduce((total, value) => total + value / 2, 0),
  );
  const raw = new Float32Array(width * height);
  let max = 0;
  for (let i = 0; i < raw.length; i++) {
    const p = i * 4;
    const alpha = rgba[p + 3]! / 255;
    const value = transparentBackground
      ? alpha
      : alpha *
        Math.hypot(
          rgba[p]! - background[0]!,
          rgba[p + 1]! - background[1]!,
          rgba[p + 2]! - background[2]!,
        );
    raw[i] = value;
    if (value > max) max = value;
  }
  if (transparentBackground ? max < 0.5 : max < 40) {
    throw new Error(
      'No engraving outline found. Use a high-contrast logo with a plain background.',
    );
  }
  const stride = width + 2;
  const field = new Float32Array(stride * (height + 2));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      field[(y + 1) * stride + x + 1] = Math.min(1, raw[y * width + x]! / max);
    }
  }
  return field;
}
