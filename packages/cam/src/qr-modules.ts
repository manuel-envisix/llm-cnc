type Pt = [number, number];

/**
 * QR code from a picture (Estlcam: the QR function). A picture of a QR code is read into its
 * module grid, and each dark module (light with `invert`) becomes a small area to cut.
 */

export interface QrGrid {
  /** rows[0] is the top row; true is a module to cut. */
  rows: boolean[][];
  cols: number;
}

/** Luminance 0..255 of each pixel; transparent pixels count as white. */
const luminance = (rgba: Uint8Array, i: number) => {
  const a = rgba[i * 4 + 3]! / 255;
  return (
    (0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!) * a + 255 * (1 - a)
  );
};

/**
 * Reads the module grid of a QR code picture: the dark pixels give the frame of the code, the
 * shortest run of one colour is a module. Throws when the picture holds no dark pixel.
 */
export function readQrGrid(
  image: { width: number; height: number; rgba: Uint8Array },
  invert = false,
): QrGrid {
  const { width, height, rgba } = image;
  const dark = (x: number, y: number) => luminance(rgba, y * width + x) < 128;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!dark(x, y)) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (x1 < 0) throw new Error('The picture has no dark pixels to read a QR code from');
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  // The shortest run of equal pixels along the rows and columns is one module.
  let module = Math.max(w, h);
  const runs = (length: number, at: (k: number) => boolean) => {
    let start = 0;
    for (let k = 1; k <= length; k++) {
      if (k === length || at(k) !== at(start)) {
        module = Math.min(module, k - start);
        start = k;
      }
    }
  };
  for (let y = y0; y <= y1; y++) runs(w, (k) => dark(x0 + k, y));
  for (let x = x0; x <= x1; x++) runs(h, (k) => dark(x, y0 + k));
  // A picture that was scaled has soft edges: runs of 1 pixel are noise.
  if (module < 2) module = Math.max(1, Math.round(Math.min(w, h) / 25));
  const cols = Math.max(1, Math.round(w / module));
  const rows = Math.max(1, Math.round(h / module));
  const grid: boolean[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < cols; c++) {
      const x = Math.min(x1, Math.floor(x0 + ((c + 0.5) * w) / cols));
      const y = Math.min(y1, Math.floor(y0 + ((r + 0.5) * h) / rows));
      row.push(dark(x, y) !== invert);
    }
    grid.push(row);
  }
  return { rows: grid, cols };
}

export const QR_STYLES = ['pocket', 'drill'] as const;
export type QrStyle = (typeof QR_STYLES)[number];

export interface QrPlan {
  contours: Pt[][];
  mode: 'pocket' | 'drill';
  widthMm: number;
  heightMm: number;
}

/**
 * The areas to cut. Pocket: neighbouring modules of a row are one rectangle, `overlapMm` wider on
 * each side so they join; `sizeMm` is the width of the code. Drill: one hole per module, as wide as
 * the tool (the size follows from the tool diameter, as in Estlcam), `overlapMm` closer together.
 * (x, y) is the lower left corner.
 */
export function planQr(
  grid: QrGrid,
  options: {
    style: QrStyle;
    sizeMm: number;
    toolDiameterMm: number;
    overlapMm: number;
    x: number;
    y: number;
  },
): QrPlan {
  const { style, overlapMm, x, y } = options;
  const pitch =
    style === 'drill'
      ? Math.max(0.1, options.toolDiameterMm - overlapMm)
      : options.sizeMm / grid.cols;
  const rowsCount = grid.rows.length;
  const contours: Pt[][] = [];
  const rect = (xa: number, ya: number, xb: number, yb: number): Pt[] => [
    [xa, ya],
    [xb, ya],
    [xb, yb],
    [xa, yb],
  ];
  grid.rows.forEach((row, r) => {
    // Row 0 is the top of the picture.
    const bottom = y + (rowsCount - 1 - r) * pitch;
    let c = 0;
    while (c < row.length) {
      if (!row[c]) {
        c++;
        continue;
      }
      let end = c;
      if (style === 'pocket') while (end + 1 < row.length && row[end + 1]) end++;
      const left = x + c * pitch;
      const right = x + (end + 1) * pitch;
      if (style === 'drill') {
        // A square the size of one module: the drill goes to its centre.
        contours.push(rect(left, bottom, right, bottom + pitch));
      } else {
        contours.push(
          rect(
            left - overlapMm / 2,
            bottom - overlapMm / 2,
            right + overlapMm / 2,
            bottom + pitch + overlapMm / 2,
          ),
        );
      }
      c = end + 1;
    }
  });
  return {
    contours,
    mode: style,
    widthMm: grid.cols * pitch,
    heightMm: rowsCount * pitch,
  };
}
