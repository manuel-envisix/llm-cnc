import { OUTLINE_FONT } from './outline-font.data.ts';

type Pt = [number, number];

/**
 * Text in an outline font (Estlcam: the regular fonts next to the single stroke ones). The letters
 * become closed contours: the outline of each letter and its counters, as drawn contours that the
 * styles of `outlineTextStyle` give an operation.
 */

/** The styles of Estlcam's text tool for outline fonts. */
export const OUTLINE_TEXT_STYLES = [
  'engraving',
  'inner',
  'outer',
  'pocket',
  'pocket-outside',
  'carve',
  'carve-outside',
  'layer',
] as const;
export type OutlineTextStyle = (typeof OUTLINE_TEXT_STYLES)[number];

export const OUTLINE_FRAMES = ['rectangle', 'rounded'] as const;
export type OutlineFrame = (typeof OUTLINE_FRAMES)[number];

/**
 * Estlcam's size field is not the em: a capital O of a 10 mm text is 13.7 mm tall (measured with
 * DejaVu Sans, open question E15). Here the same ratio holds for the capital O of the font.
 */
const O_HEIGHT_PER_SIZE = 1.37;
/** The frame around the text of the outside styles is 0.75 of the size wider on each side (E15). */
const FRAME_MARGIN_PER_SIZE = 0.75;

export interface OutlineLetter {
  char: string;
  /** Outline, counter-clockwise (Y up). */
  outer: Pt[];
  /** Counters, clockwise. */
  holes: Pt[][];
}

export interface OutlineLayout {
  letters: OutlineLetter[];
  widthMm: number;
  /** Lowest and highest point of the letters. */
  minY: number;
  maxY: number;
}

/** Characters of the font among the given ones; the others are not in it. */
export function unsupportedOutlineCharacters(text: string): string[] {
  return [...new Set([...text].filter((c) => !(c in OUTLINE_FONT.glyphs)))];
}

const area = (loop: readonly Pt[]) => {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i]!;
    const q = loop[(i + 1) % loop.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};

const inside = (p: Pt, loop: readonly Pt[]) => {
  let c = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i]!;
    const b = loop[j]!;
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      c = !c;
    }
  }
  return c;
};

/** The contours of one glyph path, curves flattened to at most `tolerance` font units. */
function flatten(path: string, tolerance: number): Pt[][] {
  const loops: Pt[][] = [];
  let cur: Pt[] = [];
  let at: Pt = [0, 0];
  const tokens = path.match(/[MLQCZ][^MLQCZ]*/g) ?? [];
  for (const t of tokens) {
    const n = t.slice(1).trim().split(/\s+/).filter(Boolean).map(Number);
    switch (t[0]) {
      case 'M':
        if (cur.length) loops.push(cur);
        at = [n[0]!, n[1]!];
        cur = [at];
        break;
      case 'L':
        at = [n[0]!, n[1]!];
        cur.push(at);
        break;
      case 'Q': {
        const [x1, y1, x, y] = n as [number, number, number, number];
        const steps = curveSteps(at, [x1, y1], [x, y], tolerance);
        for (let k = 1; k <= steps; k++) {
          const u = k / steps;
          cur.push([
            (1 - u) ** 2 * at[0] + 2 * (1 - u) * u * x1 + u * u * x,
            (1 - u) ** 2 * at[1] + 2 * (1 - u) * u * y1 + u * u * y,
          ]);
        }
        at = [x, y];
        break;
      }
      case 'C': {
        const [x1, y1, x2, y2, x, y] = n as [number, number, number, number, number, number];
        const steps = curveSteps(at, [x1, y1], [x, y], tolerance, [x2, y2]);
        for (let k = 1; k <= steps; k++) {
          const u = k / steps;
          const w = 1 - u;
          cur.push([
            w ** 3 * at[0] + 3 * w * w * u * x1 + 3 * w * u * u * x2 + u ** 3 * x,
            w ** 3 * at[1] + 3 * w * w * u * y1 + 3 * w * u * u * y2 + u ** 3 * y,
          ]);
        }
        at = [x, y];
        break;
      }
      default:
        if (cur.length) loops.push(cur);
        cur = [];
    }
  }
  if (cur.length) loops.push(cur);
  return loops;
}

function curveSteps(a: Pt, c1: Pt, b: Pt, tolerance: number, c2?: Pt): number {
  // The control polygon bends the curve at most by its distance from the chord.
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const off = (c: Pt) =>
    Math.abs((b[0] - a[0]) * (a[1] - c[1]) - (a[0] - c[0]) * (b[1] - a[1])) / chord;
  const dev = Math.max(off(c1), c2 ? off(c2) : 0);
  return Math.max(2, Math.min(24, Math.ceil(Math.sqrt(dev / (4 * tolerance)) * 2)));
}

const clean = (loop: Pt[]): Pt[] => {
  const out: Pt[] = [];
  for (const p of loop) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
  }
  const f = out[0];
  const l = out[out.length - 1];
  if (f && l && out.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) <= 1e-6) out.pop();
  return out;
};

const O = OUTLINE_FONT.glyphs['O'];
const SCALE_PER_SIZE = O
  ? (() => {
      const ys = flatten(O[1], 4)
        .flat()
        .map((p) => p[1]);
      return O_HEIGHT_PER_SIZE / (Math.max(...ys) - Math.min(...ys));
    })()
  : 1 / OUTLINE_FONT.unitsPerEm;

/**
 * Lays the text out from (0, 0) on its baseline, to the right; mm. Spaces and unknown characters
 * advance without a contour. `charSpacingMm` is added after each letter.
 */
export function layoutOutlineText(
  text: string,
  sizeMm: number,
  options: { charWidth?: number; charSpacingMm?: number; wordSpacingMm?: number } = {},
): OutlineLayout {
  const k = sizeMm * SCALE_PER_SIZE;
  const stretch = options.charWidth ?? 1;
  const letters: OutlineLetter[] = [];
  let x = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const char of text) {
    const g = OUTLINE_FONT.glyphs[char];
    if (!g) continue;
    const loops = flatten(g[1], 0.35 / k)
      .map(clean)
      .filter((l) => l.length >= 3 && Math.abs(area(l)) > 1e-9);
    // A counter lies inside an odd number of other contours of the letter.
    const depth = loops.map((l, i) => loops.filter((m, j) => j !== i && inside(l[0]!, m)).length);
    const place = (l: Pt[], hole: boolean): Pt[] => {
      const pts = l.map(([u, v]): Pt => [x + u * k * stretch, v * k]);
      // Outlines run counter-clockwise, counters clockwise: left of the way is always the letter.
      return area(pts) > 0 === !hole ? pts : pts.reverse();
    };
    const parts = loops.map((l, i) => ({ l, hole: depth[i]! % 2 === 1, i }));
    for (const o of parts.filter((p) => !p.hole)) {
      const holes = parts
        .filter((p) => p.hole && inside(p.l[0]!, o.l))
        .map((p) => place(p.l, true));
      const outer = place(o.l, false);
      letters.push({ char, outer, holes });
      for (const p of outer) {
        minY = Math.min(minY, p[1]);
        maxY = Math.max(maxY, p[1]);
      }
    }
    x += (g[0] * k + (options.charSpacingMm ?? 0)) * stretch;
    if (char === ' ') x += options.wordSpacingMm ?? 0;
  }
  return {
    letters,
    widthMm: x,
    minY: minY === Infinity ? 0 : minY,
    maxY: maxY === -Infinity ? 0 : maxY,
  };
}

/** One contour of a text object and what it is in the letter. */
export interface OutlineContour {
  points: Pt[];
  role: 'outer' | 'hole' | 'frame';
  /** Letter number in the text; the frame has none. */
  letter: number | null;
}

export interface OutlineTextPlan {
  contours: OutlineContour[];
  /** Operation, and for engravings the side of the line, per contour (same order). */
  operations: {
    mode: 'outline' | 'pocket' | 'vcarve' | 'skip' | 'island';
    side?: 'left' | 'right';
  }[];
  widthMm: number;
}

/**
 * The drawn contours of a text and the operation each gets, by style (Estlcam text styles):
 * engraving runs the tool centre on the outlines, inner and outer beside them, pocket clears the
 * letters and carve V-carves them; the two outside styles cut a negative: a frame is the pocket
 * or carve and the letters stand in it as islands. Layer only draws the contours.
 *
 * `x`, `y`: the start of the baseline. `align`: where that point lies on the text.
 */
export function planOutlineText(
  text: string,
  options: {
    sizeMm: number;
    style: OutlineTextStyle;
    x: number;
    y: number;
    align?: 'left' | 'centre' | 'right';
    frame?: OutlineFrame;
    charWidth?: number;
    charSpacingMm?: number;
    wordSpacingMm?: number;
  },
): OutlineTextPlan {
  const laid = layoutOutlineText(text, options.sizeMm, options);
  const shift =
    options.align === 'centre' ? laid.widthMm / 2 : options.align === 'right' ? laid.widthMm : 0;
  const move = (loop: Pt[]): Pt[] => loop.map(([u, v]) => [u - shift + options.x, v + options.y]);
  const contours: OutlineContour[] = [];
  laid.letters.forEach((letter, i) => {
    contours.push({ points: move(letter.outer), role: 'outer', letter: i });
    for (const h of letter.holes) contours.push({ points: move(h), role: 'hole', letter: i });
  });
  const style = options.style;
  const negative = style === 'pocket-outside' || style === 'carve-outside';
  const operations: OutlineTextPlan['operations'] = [];
  if (negative) {
    // The frame is the area that is cut; each letter is left standing, its counters are cut again.
    const m = options.sizeMm * FRAME_MARGIN_PER_SIZE;
    const x0 = options.x - shift - m;
    const x1 = options.x - shift + laid.widthMm + m;
    const y0 = options.y + laid.minY - m;
    const y1 = options.y + laid.maxY + m;
    contours.unshift({
      points: framePoints(x0, y0, x1, y1, options.frame ?? 'rounded', m),
      role: 'frame',
      letter: null,
    });
  }
  for (const c of contours) {
    const cut = style === 'carve' || style === 'carve-outside' ? 'vcarve' : 'pocket';
    if (style === 'layer') operations.push({ mode: 'skip' });
    else if (negative) {
      operations.push(
        c.role === 'frame'
          ? { mode: cut }
          : c.role === 'outer'
            ? { mode: 'island' }
            : { mode: cut },
      );
    } else if (style === 'pocket' || style === 'carve') {
      operations.push(c.role === 'hole' ? { mode: 'island' } : { mode: cut });
    } else {
      operations.push({
        mode: 'outline',
        ...(style === 'inner'
          ? { side: 'left' as const }
          : style === 'outer'
            ? { side: 'right' as const }
            : {}),
      });
    }
  }
  return { contours, operations, widthMm: laid.widthMm };
}

function framePoints(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  kind: OutlineFrame,
  m: number,
): Pt[] {
  if (kind === 'rectangle') {
    return [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
  }
  // Rounded corners; the radius is the margin, at most half the short side.
  const r = Math.min(m, (x1 - x0) / 2, (y1 - y0) / 2);
  const out: Pt[] = [];
  const corner = (cx: number, cy: number, from: number) => {
    for (let s = 0; s <= 6; s++) {
      const a = ((from + (90 * s) / 6) * Math.PI) / 180;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  corner(x1 - r, y0 + r, -90);
  corner(x1 - r, y1 - r, 0);
  corner(x0 + r, y1 - r, 90);
  corner(x0 + r, y0 + r, 180);
  return out;
}
