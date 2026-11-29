/**
 * "Envisix Stroke Sans": a minimal single-stroke (centre-line) font for engraving, drawn for this
 * project and MIT licensed like the rest of the repository. Coordinates are in cap-height units:
 * y = 0 baseline, y = 1 cap height. Lowercase input is engraved in capitals.
 */
export type Point2 = [number, number];
export interface Glyph {
  advance: number;
  strokes: Point2[][];
}

const DEG = Math.PI / 180;

/** Elliptical arc from angle a0 to a1 (degrees; direction follows the sign of a1 - a0). */
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): Point2[] {
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 8));
  const pts: Point2[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (a0 + ((a1 - a0) * i) / n) * DEG;
    pts.push([round(cx + rx * Math.cos(a)), round(cy + ry * Math.sin(a))]);
  }
  return pts;
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;
const join = (...parts: Point2[][]): Point2[] => {
  const out: Point2[] = [];
  for (const part of parts) {
    for (const p of part) {
      const last = out[out.length - 1];
      if (!last || Math.abs(last[0] - p[0]) > 1e-6 || Math.abs(last[1] - p[1]) > 1e-6) out.push(p);
    }
  }
  return out;
};
const g = (advance: number, ...strokes: Point2[][]): Glyph => ({ advance, strokes });

export const STROKE_FONT: Readonly<Record<string, Glyph>> = {
  A: g(
    0.7,
    [
      [0, 0],
      [0.35, 1],
      [0.7, 0],
    ],
    [
      [0.13, 0.38],
      [0.57, 0.38],
    ],
  ),
  B: g(
    0.7,
    join(
      [
        [0, 0],
        [0, 1],
        [0.4, 1],
      ],
      arc(0.4, 0.75, 0.25, 0.25, 90, -90),
      [[0, 0.5]],
    ),
    join(
      [
        [0.4, 0.5],
        [0.45, 0.5],
      ],
      arc(0.45, 0.25, 0.25, 0.25, 90, -90),
      [[0, 0]],
    ),
  ),
  C: g(0.75, arc(0.4, 0.5, 0.4, 0.5, 45, 315)),
  D: g(
    0.7,
    join(
      [
        [0, 0],
        [0, 1],
        [0.3, 1],
      ],
      arc(0.3, 0.5, 0.4, 0.5, 90, -90),
      [[0, 0]],
    ),
  ),
  E: g(
    0.6,
    [
      [0.6, 1],
      [0, 1],
      [0, 0],
      [0.6, 0],
    ],
    [
      [0, 0.5],
      [0.45, 0.5],
    ],
  ),
  F: g(
    0.6,
    [
      [0.6, 1],
      [0, 1],
      [0, 0],
    ],
    [
      [0, 0.5],
      [0.45, 0.5],
    ],
  ),
  G: g(0.8, join(arc(0.4, 0.5, 0.4, 0.5, 45, 360), [[0.45, 0.5]])),
  H: g(
    0.7,
    [
      [0, 0],
      [0, 1],
    ],
    [
      [0.7, 0],
      [0.7, 1],
    ],
    [
      [0, 0.5],
      [0.7, 0.5],
    ],
  ),
  I: g(0, [
    [0, 0],
    [0, 1],
  ]),
  J: g(
    0.5,
    join(
      [
        [0.5, 1],
        [0.5, 0.25],
      ],
      arc(0.25, 0.25, 0.25, 0.25, 0, -180),
    ),
  ),
  K: g(
    0.65,
    [
      [0, 0],
      [0, 1],
    ],
    [
      [0.65, 1],
      [0, 0.4],
    ],
    [
      [0.22, 0.6],
      [0.65, 0],
    ],
  ),
  L: g(0.6, [
    [0, 1],
    [0, 0],
    [0.6, 0],
  ]),
  M: g(0.8, [
    [0, 0],
    [0, 1],
    [0.4, 0.35],
    [0.8, 1],
    [0.8, 0],
  ]),
  N: g(0.7, [
    [0, 0],
    [0, 1],
    [0.7, 0],
    [0.7, 1],
  ]),
  O: g(0.8, arc(0.4, 0.5, 0.4, 0.5, 90, 450)),
  P: g(
    0.65,
    join(
      [
        [0, 0],
        [0, 1],
        [0.4, 1],
      ],
      arc(0.4, 0.75, 0.25, 0.25, 90, -90),
      [[0, 0.5]],
    ),
  ),
  Q: g(0.8, arc(0.4, 0.5, 0.4, 0.5, 90, 450), [
    [0.5, 0.25],
    [0.8, -0.05],
  ]),
  R: g(
    0.65,
    join(
      [
        [0, 0],
        [0, 1],
        [0.4, 1],
      ],
      arc(0.4, 0.75, 0.25, 0.25, 90, -90),
      [[0, 0.5]],
    ),
    [
      [0.35, 0.5],
      [0.65, 0],
    ],
  ),
  S: g(0.65, join(arc(0.33, 0.75, 0.3, 0.25, 30, 270), arc(0.33, 0.25, 0.32, 0.25, 90, -150))),
  T: g(
    0.7,
    [
      [0, 1],
      [0.7, 1],
    ],
    [
      [0.35, 1],
      [0.35, 0],
    ],
  ),
  U: g(
    0.7,
    join(
      [
        [0, 1],
        [0, 0.3],
      ],
      arc(0.35, 0.3, 0.35, 0.3, 180, 360),
      [[0.7, 1]],
    ),
  ),
  V: g(0.7, [
    [0, 1],
    [0.35, 0],
    [0.7, 1],
  ]),
  W: g(0.9, [
    [0, 1],
    [0.22, 0],
    [0.45, 0.65],
    [0.68, 0],
    [0.9, 1],
  ]),
  X: g(
    0.7,
    [
      [0, 0],
      [0.7, 1],
    ],
    [
      [0, 1],
      [0.7, 0],
    ],
  ),
  Y: g(
    0.7,
    [
      [0, 1],
      [0.35, 0.5],
      [0.7, 1],
    ],
    [
      [0.35, 0.5],
      [0.35, 0],
    ],
  ),
  Z: g(0.7, [
    [0, 1],
    [0.7, 1],
    [0, 0],
    [0.7, 0],
  ]),
  '0': g(0.6, arc(0.3, 0.5, 0.3, 0.5, 90, 450)),
  '1': g(0.35, [
    [0.05, 0.8],
    [0.3, 1],
    [0.3, 0],
  ]),
  '2': g(
    0.6,
    join(arc(0.3, 0.7, 0.3, 0.3, 160, -30), [
      [0, 0],
      [0.6, 0],
    ]),
  ),
  '3': g(0.6, join(arc(0.3, 0.75, 0.28, 0.25, 150, -90), arc(0.3, 0.25, 0.3, 0.25, 90, -150))),
  '4': g(0.6, [
    [0.45, 0],
    [0.45, 1],
    [0, 0.3],
    [0.6, 0.3],
  ]),
  '5': g(
    0.6,
    join(
      [
        [0.55, 1],
        [0.05, 1],
        [0, 0.6],
      ],
      arc(0.3, 0.33, 0.3, 0.33, 125, -140),
    ),
  ),
  '6': g(
    0.6,
    join(
      [
        [0.45, 1],
        [0.2, 0.9],
        [0.05, 0.65],
        [0, 0.3],
      ],
      arc(0.3, 0.3, 0.3, 0.3, 180, 540),
    ),
  ),
  '7': g(0.6, [
    [0, 1],
    [0.6, 1],
    [0.2, 0],
  ]),
  '8': g(0.6, arc(0.3, 0.76, 0.25, 0.24, -90, 270), arc(0.3, 0.26, 0.3, 0.26, 90, 450)),
  '9': g(
    0.6,
    join(arc(0.3, 0.7, 0.3, 0.3, 0, 360), [
      [0.55, 0.35],
      [0.4, 0.1],
      [0.15, 0],
    ]),
  ),
  '-': g(0.4, [
    [0, 0.5],
    [0.4, 0.5],
  ]),
  '.': g(0, [
    [0, 0],
    [0, 0.02],
  ]),
  '!': g(
    0,
    [
      [0, 1],
      [0, 0.3],
    ],
    [
      [0, 0],
      [0, 0.02],
    ],
  ),
  '&': g(0.7, [
    [0.7, 0],
    [0.15, 0.65],
    [0.15, 0.9],
    [0.3, 1],
    [0.45, 0.9],
    [0.45, 0.7],
    [0, 0.3],
    [0.05, 0.08],
    [0.25, 0],
    [0.45, 0.08],
    [0.65, 0.35],
  ]),
  ' ': g(0.5),
};

export const SUPPORTED_CHARACTERS = Object.keys(STROKE_FONT).join('');

/** Characters in `text` the font cannot engrave (after upper-casing). */
export function unsupportedCharacters(text: string): string[] {
  return [...new Set([...text.toUpperCase()].filter((c) => !(c in STROKE_FONT)))];
}

export interface TextLayoutOptions {
  heightMm: number;
  /** Gap between glyphs in cap-height units. Default 0.25. */
  letterSpacing?: number;
}

export interface LaidOutText {
  /** Polylines in mm, origin at the left end of the baseline. */
  strokes: Point2[][];
  widthMm: number;
  heightMm: number;
  /** Lowest point (descenders such as Q's tail), mm; usually 0. */
  minYMm: number;
}

/** Width of `text` in cap-height units. */
export function textWidthUnits(text: string, letterSpacing = 0.25): number {
  const chars = [...text.toUpperCase()];
  let width = 0;
  chars.forEach((c, i) => {
    const glyph = STROKE_FONT[c];
    if (!glyph) return;
    width += glyph.advance + (i < chars.length - 1 ? letterSpacing : 0);
  });
  return width;
}

export function layoutText(text: string, options: TextLayoutOptions): LaidOutText {
  const spacing = options.letterSpacing ?? 0.25;
  const h = options.heightMm;
  const strokes: Point2[][] = [];
  let cursor = 0;
  let minY = 0;
  const chars = [...text.toUpperCase()];
  chars.forEach((c, i) => {
    const glyph = STROKE_FONT[c];
    if (!glyph) throw new Error(`Character '${c}' is not in the stroke font`);
    for (const stroke of glyph.strokes) {
      strokes.push(stroke.map(([x, y]) => [(cursor + x) * h, y * h] as Point2));
      for (const [, y] of stroke) minY = Math.min(minY, y * h);
    }
    cursor += glyph.advance + (i < chars.length - 1 ? spacing : 0);
  });
  return { strokes, widthMm: cursor * h, heightMm: h, minYMm: minY };
}
