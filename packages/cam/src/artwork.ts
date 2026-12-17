import { layoutText, textGaps, type FontId } from './stroke-font.ts';
import { isoContoursMulti, signedArea, simplifyClosed, type Pt } from './contour.ts';
import {
  arcPositionOf,
  asCircle,
  depthLevels,
  loopFrom,
  offsetLoop,
  pathLength,
  pointAtLength,
} from './offset.ts';
import { svgToPolylines } from './svg.ts';

/**
 * Artwork engraving: a drawing (closed outlines, e.g. a traced logo) split into shapes ("regions":
 * an outer outline with its holes). Each region is cut in one of these modes:
 *
 * - `outline`: the tool centre follows the outlines (classic line engraving).
 * - `pocket`:  the inside is cleared; the tool stays inside, so the outer edge is exact. With a
 *              V-bit this is a V-carve capped at the depth (sharp walls, flat bottom).
 * - `vcarve`:  V-bit only. The depth follows the local width of the shape, so the groove meets the
 *              outline exactly and corners stay sharp. Depth is capped; wider areas get a flat bottom.
 * - `skip`:    not cut.
 *
 * Cutting shapes out of the stock (through it, into the spoilboard; needs a spoilboard):
 *
 * - `part`:      the shape is a part. Its outside is cut with the tool outside the edge, held by
 *                 tabs; its holes are milled out completely first, so no waste piece comes loose.
 *                 A hole as big as the tool is drilled.
 * - `part-open`: like `part`, but holes are only cut along their inside edge (faster; the waste
 *                 inside each hole comes loose).
 * - `cutout`:    the shape is removed from the stock: cut with the tool inside its edge, with tabs.
 * - `circle-pocket`: Estlcam "Kreistasche": the shape is milled out completely in rings from
 *                 the centre outwards, entering on a helix; with arcs on, round rings are G2/G3.
 *                 At or below the stock thickness it goes through, into the spoilboard.
 *
 * Pockets and V-carving use a Euclidean distance field of each region: toolpaths are iso-contours
 * of the distance to the outline (offset curves for arbitrary shapes with holes).
 */
export type RegionMode =
  | 'outline'
  | 'pocket'
  | 'vcarve'
  | 'skip'
  | 'part'
  | 'part-open'
  | 'cutout'
  | 'drill'
  | 'circle-pocket'
  | 'thread'
  | 'island';
export const REGION_MODES = [
  'outline',
  'pocket',
  'vcarve',
  'skip',
  'island',
  'part',
  'part-open',
  'cutout',
  'drill',
  'circle-pocket',
  'thread',
] as const;
/** Modes that cut through the stock. */
export const THROUGH_MODES: readonly RegionMode[] = ['part', 'part-open', 'cutout'];

/** Tabs (bridges) that keep cut-out parts in place. */
export interface TabSettings {
  /** Tabs per part contour (0 = none: the part comes loose). */
  count: number;
  /** Length of the material bridge along the contour. */
  widthMm: number;
  /** Height of the bridge above the bottom of the cut (Estlcam: above the final depth). */
  heightMm: number;
  /** Rounded tabs: the tool rises and falls along a cosine instead of lifting straight. */
  round?: boolean;
  /**
   * Inverted tabs (Estlcam Haltestege invertieren): the tool cuts only where the tabs were and
   * leaves tabs where it cut, to finish a part whose clamps sat on the tabs.
   */
  inverted?: boolean;
}

export interface ArtworkTool {
  type: 'flat-end-mill' | 'ball-end-mill' | 'v-bit' | 'thread-mill';
  diameterMm: number;
  angleDeg?: number | undefined;
  tipDiameterMm?: number | undefined;
  /** Thread mill (Estlcam Gewindefräser): thread pitch and major diameter of the inside thread. */
  pitchMm?: number | undefined;
  threadDiameterMm?: number | undefined;
}

export interface ArtworkRegion {
  index: number;
  /** Outer outline first, then its holes. Closed (last point equals first). mm, Y up. */
  loops: Pt[][];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  areaMm2: number;
  /** DXF layer of the outer outline (null for drawings without layers). */
  layer: string | null;
  /** Index of the shape this one is a copy of (CAM-09). */
  copyOf?: number;
  /**
   * How many other shapes this one lies inside (shapes on other DXF layers count). Through cuts
   * inside another shape run before it, so the outer piece is still held while they are cut.
   */
  insideDepth?: number;
  /**
   * The shape lies inside a shape on another DXF layer (a bore inside a part, say). Such shapes
   * default to a cut-out instead of a part.
   */
  insideOtherLayer?: boolean;
  /** A placed shape: the centre it was turned about (its centre before placement). */
  pivot?: Pt;
}

/**
 * Where a shape sits, about its own centre: mirrored left to right (`mirror`, before turning),
 * scaled by `scale`, turned by `rotateDeg`, then moved by `dxMm`, `dyMm`. A top to bottom mirror
 * is `mirror` plus 180 degrees.
 */
export interface ShapePlacement {
  dxMm: number;
  dyMm: number;
  rotateDeg: number;
  mirror?: boolean | undefined;
  scale?: number | undefined;
}

/** True when the placement leaves the shape where the drawing has it. */
export function isNeutralPlacement(p: ShapePlacement): boolean {
  return p.dxMm === 0 && p.dyMm === 0 && p.rotateDeg === 0 && !p.mirror && (p.scale ?? 1) === 1;
}

/**
 * A closed contour drawn on the CAM page (Estlcam: manual contour). Its points are drawing
 * coordinates in mm, without the closing point.
 */
export interface DrawnContour {
  points: Pt[];
  layer?: string | null | undefined;
}

/**
 * One contour of a drawing shape as an object of its own (Estlcam works per contour): `loop` 0 is
 * the outer outline, 1 and up are the holes. A hole cut on its own does not need its outline.
 */
export interface ContourCopy {
  shape: number;
  loop: number;
}

/**
 * An added shape: a copy of the drawing shape with that index, a drawn contour, or one contour
 * of a drawing shape.
 */
export type AddedShape = number | DrawnContour | ContourCopy;

export const isContourCopy = (entry: AddedShape): entry is ContourCopy =>
  typeof entry === 'object' && 'shape' in entry;

/** The region an added shape becomes, with the given index; null when it does not exist. */
export function addedRegion(
  source: readonly ArtworkRegion[],
  entry: AddedShape,
  index: number,
): ArtworkRegion | null {
  if (typeof entry === 'number') {
    const of = source[entry];
    return of ? { ...of, index, copyOf: entry } : null;
  }
  if (isContourCopy(entry)) {
    const of = source[entry.shape];
    const loop = of?.loops[entry.loop];
    if (!of || !loop) return null;
    return drawnRegion({ points: loop.slice(0, -1), layer: of.layer }, index);
  }
  return drawnRegion(entry, index);
}

/** The region of a drawn contour, with the given index. */
export function drawnRegion(contour: DrawnContour, index: number): ArtworkRegion | null {
  const loop = close(contour.points);
  if (loop.length < 4) return null;
  const area = Math.abs(signedArea(loop));
  if (area < 1e-6) return null;
  return { index, loops: [loop], ...bbox(loop), areaMm2: area, layer: contour.layer ?? null };
}

/**
 * Applies hand placement to the geometry: appends the added shapes (copies of a drawing shape or
 * drawn contours, each getting the next free index), then moves and turns every shape by its
 * placement. An added shape that does not exist (an unknown index, a contour without area) is
 * left out; the server refuses those before they are stored.
 */
/**
 * Text in an engraving font, added to a drawing as open lines (Estlcam: Text). It starts at
 * (xMm, yMm) on its baseline and runs at angleDeg; with `line` it follows that open line of the
 * drawing instead, centred on it (Estlcam: text along a line).
 */
export interface ArtworkText {
  text: string;
  heightMm: number;
  xMm?: number | undefined;
  yMm?: number | undefined;
  angleDeg?: number | undefined;
  line?: number | undefined;
  /** Gap between the line and the baseline (mm, to the left of the line's direction). */
  offsetMm?: number | undefined;
  /** Engraving font (Estlcam: Schriftart); default the stroke font. */
  font?: FontId | undefined;
  /** Slanted by 12° (Estlcam: kursiv). */
  italic?: boolean | undefined;
  /**
   * Alignment (Estlcam's four buttons): free text hangs left, centre or right of its point; along
   * a line it starts at the line's start, sits in the middle, ends at its end, or justify spreads
   * it over the whole line. Missing: left for free text, centre along a line.
   */
  align?: TextAlign | undefined;
  /** Along a line: run from the line's end backwards (Estlcam: from the end nearest the click). */
  reverse?: boolean | undefined;
}

export const TEXT_ALIGNS = ['left', 'centre', 'right', 'justify'] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

/** The strokes of one text in drawing mm. */
export function textStrokes(text: ArtworkText, lines: readonly Pt[][]): Pt[][] {
  const style = { heightMm: text.heightMm, font: text.font, italic: text.italic };
  let laid = layoutText(text.text, style);
  const drawn = text.line !== undefined ? lines[text.line] : undefined;
  const path = drawn && text.reverse ? [...drawn].reverse() : drawn;
  if (path && path.length >= 2) {
    const seg: { a: Pt; len: number; at: number; ux: number; uy: number }[] = [];
    let total = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!;
      const b = path[i]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-9) continue;
      seg.push({ a, len, at: total, ux: (b[0] - a[0]) / len, uy: (b[1] - a[1]) / len });
      total += len;
    }
    if (seg.length) {
      const align = text.align ?? 'centre';
      const gaps = textGaps(text.text, text.font);
      if (align === 'justify' && gaps > 0 && laid.widthMm < total) {
        // Spread over the whole line: the spare length goes between the characters.
        const plain = layoutText(text.text, { ...style, letterSpacing: 0 });
        laid = layoutText(text.text, {
          ...style,
          letterSpacing: (total - plain.widthMm) / gaps / text.heightMm,
        });
      }
      const start =
        align === 'left' || align === 'justify'
          ? 0
          : align === 'right'
            ? total - laid.widthMm
            : (total - laid.widthMm) / 2;
      const off = text.offsetMm ?? 0;
      const place = ([u, v]: Pt): Pt => {
        const d = start + u;
        const k = seg.find((q) => d <= q.at + q.len) ?? seg[seg.length - 1]!;
        const t = d - k.at;
        const h = v + off;
        return [k.a[0] + k.ux * t - k.uy * h, k.a[1] + k.uy * t + k.ux * h];
      };
      // Long strokes are split so they bend with the line.
      return laid.strokes.map((stroke) => densify(stroke, 1).map(place));
    }
  }
  const a = ((text.angleDeg ?? 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  // Free text hangs from its point by its alignment; justify needs a line.
  const shift =
    text.align === 'centre' ? laid.widthMm / 2 : text.align === 'right' ? laid.widthMm : 0;
  const x0 = (text.xMm ?? 0) - shift * c;
  const y0 = (text.yMm ?? 0) - shift * sn;
  return laid.strokes.map((stroke) =>
    stroke.map(([u, v]): Pt => [x0 + u * c - v * sn, y0 + u * sn + v * c]),
  );
}

function densify(points: readonly Pt[], step: number): Pt[] {
  const out: Pt[] = [];
  points.forEach((p, i) => {
    const q = points[i - 1];
    if (q) {
      const n = Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / step);
      for (let k = 1; k < n; k++)
        out.push([q[0] + ((p[0] - q[0]) * k) / n, q[1] + ((p[1] - q[1]) * k) / n]);
    }
    out.push(p);
  });
  return out;
}

export function layoutGeometry(
  geometry: ArtworkGeometry,
  copies: readonly AddedShape[],
  layout: Readonly<Record<string, ShapePlacement>>,
  texts: readonly ArtworkText[] = [],
  drawnLines: readonly Pt[][] = [],
): ArtworkGeometry {
  if (drawnLines.length) {
    // Lines drawn by hand come after the drawing's own lines, so their indexes stay the same.
    geometry = { ...geometry, lines: [...geometry.lines, ...drawnLines.map((l) => [...l])] };
  }
  if (texts.length) {
    // Text lines come after those, and may follow any of them.
    const lines = [...geometry.lines, ...texts.flatMap((t) => textStrokes(t, geometry.lines))];
    geometry = { ...geometry, lines };
  }
  if (copies.length === 0 && Object.keys(layout).length === 0) return geometry;
  const source = geometry.regions;
  const all: ArtworkRegion[] = [...source];
  for (const entry of copies) {
    const region = addedRegion(source, entry, all.length);
    if (region) all.push(region);
  }
  const regions = all.map((region) => {
    const p = layout[String(region.index)];
    if (!p || isNeutralPlacement(p)) return region;
    const cx = (region.minX + region.maxX) / 2;
    const cy = (region.minY + region.maxY) / 2;
    const a = (p.rotateDeg * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const k = p.scale ?? 1;
    const fx = p.mirror ? -k : k;
    const loops = region.loops.map((loop) => {
      const placed = loop.map(([x, y]): Pt => {
        const u = (x - cx) * fx;
        const v = (y - cy) * k;
        return [cx + u * cos - v * sin + p.dxMm, cy + u * sin + v * cos + p.dyMm];
      });
      // A mirror turns the winding round; reversing keeps outer and hole directions as drawn.
      return p.mirror ? placed.reverse() : placed;
    });
    const outer = loops[0] ?? [];
    const xs = outer.map((q) => q[0]);
    const ys = outer.map((q) => q[1]);
    return {
      ...region,
      loops,
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
      pivot: [cx, cy] as Pt,
    };
  });
  return { ...geometry, regions };
}

export interface ArtworkGeometry {
  regions: ArtworkRegion[];
  /** Open polylines of the drawing (always engraved as lines). */
  lines: Pt[][];
  widthMm: number;
  heightMm: number;
}

export interface ArtworkPath {
  points: Pt[];
  closed: boolean;
  depthMm: number;
  /** Cutting order: lower stages first. */
  stage: number;
  /** Cut at `depthMm` in one pass (V-carve levels are already incremental). */
  singlePass: boolean;
  /** Goes through the stock (part and cut-out contours, hole pockets). */
  through?: boolean;
  /** Where the tool runs relative to the loop it follows (for the cut direction). */
  cutSide?: 'outside' | 'inside';
  /**
   * Tab intervals along the path (arc length from its start, mm). A tab across the start of a
   * closed path ends past its length.
   */
  tabs?: [number, number][];
  /** Depth of the tab top below the stock surface (passes deeper than this lift over tabs). */
  tabTopDepthMm?: number;
  /** Rounded tabs: the tool rises and falls along a cosine over the tab (Estlcam). */
  tabRound?: boolean;
  /** The operator chose where the contour starts: the generator keeps that start. */
  fixedStart?: boolean;
  /** Finishing pass: the wall at its size, at full depth in one pass after the roughing. */
  finish?: boolean;
  /** Innermost ring of a depth of a pocket or hole: the tool enters there on a spiral ramp. */
  entryRamp?: boolean;
  /** The shape the path belongs to (contours that take a start or lead-in point). */
  region?: number;
  /** The object the path belongs to: `s<shape index>` or `l<open line index>` (tiles). */
  object?: string;
  /** Lead-in point: plunge here, then cut straight to the start of the contour. */
  leadFrom?: Pt;
  /** Depth cleared by the pass before (the ramp starts there). */
  rampFromMm?: number;
  /** Depth where the cut starts (Estlcam "Starttiefe"); `depthMm` is the final depth. */
  startDepthMm?: number;
  /** A drilled hole: one point, pecked (CAM-05). */
  drill?: boolean;
  /**
   * An inside thread milled at the point (Estlcam Gewinde): the tool goes down in the tap hole,
   * out to `radiusMm` and up in a helix of one `pitchMm` per turn.
   */
  /**
   * A thread milled on a helix (Estlcam Gewinde): points are the entry (the centre inside, a point
   * beside the stud outside) and the centre.
   */
  thread?: ThreadPath;
  /**
   * The area in which the tool centre may move while this path belongs to the clearing of one
   * hole: consecutive paths of the same area are joined at depth, with no lift in between.
   */
  clearArea?: { id: number; loops: Pt[][] };
}

export interface ArtworkDiagnostic {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  region?: number;
}

/** Parses the drawing, scales it to `widthMm` (origin bottom-left, Y up) and groups regions. */
export function artworkGeometry(svg: string, widthMm: number): ArtworkGeometry {
  const parsed = svgToPolylines(svg);
  const w = parsed.maxX - parsed.minX;
  const scale = w > 0 ? widthMm / w : 1;
  const loops: Pt[][] = [];
  const lines: Pt[][] = [];
  const loopLayers: (string | null)[] = [];
  for (const [pi, pl] of parsed.polylines.entries()) {
    const pts = pl.map(([x, y]): Pt => [(x - parsed.minX) * scale, (y - parsed.minY) * scale]);
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const closed = pts.length > 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6;
    if (closed && Math.abs(signedArea(pts)) > 1e-6) {
      loops.push(close(pts));
      loopLayers.push(parsed.layers[pi] ?? null);
    } else lines.push(pts);
  }

  // Nesting depth: even = outer outline of a region, odd = hole of its smallest container.
  // Contours nest only within their own DXF layer: a contour on another layer (a counterbore
  // inside a part, say) is a shape of its own with its own mode, as in Estlcam.
  const boxes = loops.map(bbox);
  const areas = loops.map((l) => Math.abs(signedArea(l)));
  const enclosing = loops.map((loop, i) => {
    const p = loop[0]!;
    const out: number[] = [];
    loops.forEach((other, j) => {
      if (j === i || areas[j]! <= areas[i]!) return;
      const b = boxes[j]!;
      if (p[0] < b.minX || p[0] > b.maxX || p[1] < b.minY || p[1] > b.maxY) return;
      if (pointInPolygon(p, other)) out.push(j);
    });
    return out;
  });
  const containers = enclosing.map((js, i) => js.filter((j) => loopLayers[j] === loopLayers[i]));
  const roots: number[] = [];
  const holesOf = new Map<number, number[]>();
  loops.forEach((_, i) => {
    const depth = containers[i]!.length;
    if (depth % 2 === 0) {
      roots.push(i);
      return;
    }
    const parent = containers[i]!.reduce((best, j) => (areas[j]! < areas[best]! ? j : best));
    holesOf.set(parent, [...(holesOf.get(parent) ?? []), i]);
  });
  const rootSet = new Set(roots);
  const regions = roots
    .map((i) => {
      const regionLoops = [loops[i]!, ...(holesOf.get(i) ?? []).map((h) => loops[h]!)];
      const b = boxes[i]!;
      const holeArea = (holesOf.get(i) ?? []).reduce((a, h) => a + areas[h]!, 0);
      return {
        loops: regionLoops,
        ...b,
        areaMm2: areas[i]! - holeArea,
        layer: loopLayers[i] ?? null,
        insideDepth: enclosing[i]!.filter((j) => rootSet.has(j)).length,
        insideOtherLayer: enclosing[i]!.some((j) => loopLayers[j] !== loopLayers[i]),
      };
    })
    // Reading order: left to right, then top to bottom.
    .sort((a, b) => Math.round(a.minX) - Math.round(b.minX) || b.maxY - a.maxY)
    .map((r, index) => ({ index, ...r }));
  const height = parsed.maxY - parsed.minY;
  return { regions, lines, widthMm: w * scale, heightMm: height * scale };
}

// ---- distance field ----------------------------------------------------------------------------

interface RegionField {
  /** Signed-ish distance to the outline (mm): > 0 inside, < 0 outside. */
  d: Float32Array;
  w: number;
  h: number;
  ox: number;
  oy: number;
  cell: number;
  maxD: number;
  inside: number;
}

const INF = 1e20;

/** Rasterises a region (even-odd fill of its loops) and computes the inside distance field. */
function regionField(loops: Pt[][], cell: number): RegionField {
  const b = loops.map(bbox).reduce((a, c) => ({
    minX: Math.min(a.minX, c.minX),
    minY: Math.min(a.minY, c.minY),
    maxX: Math.max(a.maxX, c.maxX),
    maxY: Math.max(a.maxY, c.maxY),
  }));
  const pad = 2 * cell;
  const ox = b.minX - pad;
  const oy = b.minY - pad;
  const w = Math.ceil((b.maxX - b.minX + 2 * pad) / cell) + 1;
  const h = Math.ceil((b.maxY - b.minY + 2 * pad) / cell) + 1;
  const mask = new Uint8Array(w * h);
  const xs: number[] = [];
  for (let j = 0; j < h; j++) {
    const y = oy + j * cell;
    xs.length = 0;
    for (const loop of loops) {
      for (let k = 0; k + 1 < loop.length; k++) {
        const [ax, ay] = loop[k]!;
        const [bx, by] = loop[k + 1]!;
        if (ay <= y !== by <= y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil((xs[k]! - ox) / cell));
      const to = Math.min(w - 1, Math.floor((xs[k + 1]! - ox) / cell));
      for (let i = from; i <= to; i++) mask[j * w + i] = 1;
    }
  }
  const sq = edt(mask, w, h, (inside) => (inside ? INF : 0));
  const d = new Float32Array(w * h);
  let maxD = 0;
  let inside = 0;
  for (let i = 0; i < d.length; i++) {
    if (mask[i]) {
      // Distance to the nearest outside grid point, minus half a cell: distance to the outline.
      const v = Math.sqrt(sq[i]!) * cell - cell / 2;
      d[i] = v;
      if (v > maxD) maxD = v;
      inside++;
    } else d[i] = -cell;
  }
  return { d, w, h, ox, oy, cell, maxD, inside };
}

/** Squared Euclidean distance transform (Felzenszwalb–Huttenlocher), in grid units². */
function edt(mask: Uint8Array, w: number, h: number, init: (set: boolean) => number): Float64Array {
  const grid = new Float64Array(w * h);
  for (let i = 0; i < grid.length; i++) grid[i] = init(mask[i] === 1);
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const out = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const pass = (len: number, get: (k: number) => number, set: (k: number, x: number) => void) => {
    for (let k = 0; k < len; k++) f[k] = get(k);
    let m = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q]! + q * q - (f[v[m]!]! + v[m]! * v[m]!)) / (2 * q - 2 * v[m]!);
      while (s <= z[m]!) {
        m--;
        s = (f[q]! + q * q - (f[v[m]!]! + v[m]! * v[m]!)) / (2 * q - 2 * v[m]!);
      }
      m++;
      v[m] = q;
      z[m] = s;
      z[m + 1] = INF;
    }
    m = 0;
    for (let q = 0; q < len; q++) {
      while (z[m + 1]! < q) m++;
      out[q] = (q - v[m]!) ** 2 + f[v[m]!]!;
    }
    for (let k = 0; k < len; k++) set(k, out[k]!);
  };
  for (let i = 0; i < w; i++) {
    pass(
      h,
      (k) => grid[k * w + i]!,
      (k, x) => (grid[k * w + i] = x),
    );
  }
  for (let j = 0; j < h; j++) {
    pass(
      w,
      (k) => grid[j * w + k]!,
      (k, x) => (grid[j * w + k] = x),
    );
  }
  return grid;
}

/** Offset loops of a region at several distances from its outline (one pass over the grid). */
function levelLoops(field: RegionField, levels: number[]): Pt[][][] {
  return isoContoursMulti(field.d, field.w, field.h, levels).map((loops) =>
    loops
      .map((loop) =>
        loop.map(([i, j]): Pt => [field.ox + i * field.cell, field.oy + j * field.cell]),
      )
      .map((loop) => simplifyClosed(loop, field.cell / 2))
      .filter((loop) => loop.length >= 3)
      .map(close),
  );
}

/** Distance of a point to the outline, from the field (nearest grid point). */
/**
 * What a bigger tool of radius `big` left in a pocket, for a tool of radius `r`: a point of the
 * small tool's path is done when the small tool there lies wholly inside a disk the big tool's
 * centre could reach (the field is at least `big` there).
 */
function restFilter(field: RegionField, big: number, r: number) {
  const reach = big - r;
  const step = Math.max(field.cell, reach / 6);
  const offsets: Pt[] = [];
  for (let dx = -reach; dx <= reach + 1e-9; dx += step) {
    for (let dy = -reach; dy <= reach + 1e-9; dy += step) {
      if (Math.hypot(dx, dy) <= reach + 1e-9) offsets.push([dx, dy]);
    }
  }
  const done = ([x, y]: Pt) =>
    reach > 0 && offsets.some(([dx, dy]) => fieldAt(field, [x + dx, y + dy]) >= big - 1e-6);
  /** The points along a path, at most `step` apart. */
  const dense = (points: Pt[]): Pt[] =>
    points.flatMap((p, i) => {
      const q = points[i + 1];
      if (!q) return [p];
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step));
      return Array.from({ length: n }, (_, k): Pt => [
        p[0] + ((q[0] - p[0]) * k) / n,
        p[1] + ((q[1] - p[1]) * k) / n,
      ]);
    });
  return {
    /** A ring stays when any of it is left. */
    loop: (loop: Pt[]) => dense(loop).some((p) => !done(p)),
    /** An open path is cut into the runs that are left, one sample longer at each end. */
    open: (points: Pt[]): Pt[][] => {
      const pts = dense(points);
      const keep = pts.map((p) => !done(p));
      const runs: Pt[][] = [];
      let run: Pt[] = [];
      pts.forEach((p, i) => {
        if (keep[i] || keep[i - 1] || keep[i + 1]) run.push(p);
        else if (run.length) {
          runs.push(run);
          run = [];
        }
      });
      if (run.length) runs.push(run);
      return runs.filter((r) => r.length > 1);
    },
  };
}

function fieldAt(field: RegionField, [x, y]: Pt): number {
  const i = Math.round((x - field.ox) / field.cell);
  const j = Math.round((y - field.oy) / field.cell);
  if (i < 0 || j < 0 || i >= field.w || j >= field.h) return -field.cell;
  return field.d[j * field.w + i]!;
}

/**
 * The lines of a Linear pocket (Estlcam): rows across the area the tool centre may reach (inside
 * `walls`), at most `step` apart, each row clipped to that area. A row continues into the
 * overlapping piece of the next row where the straight move between them stays at least `reach`
 * from the outline; otherwise a new line starts.
 */
function linearChains(
  wallsIn: Pt[][],
  field: RegionField,
  step: number,
  reach: number,
  angle = 0,
): Pt[][] {
  // Rows run along x: the walls turn by −angle, the lines turn back by +angle.
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const turn = ([x, y]: Pt, k: number): Pt => [x * cos + k * y * sin, -k * x * sin + y * cos];
  const walls = angle ? wallsIn.map((loop) => loop.map((p) => turn(p, 1))) : wallsIn;
  const back = (p: Pt): Pt => (angle ? turn(p, -1) : p);
  const box = walls.map(bbox).reduce((a, c) => ({
    minX: Math.min(a.minX, c.minX),
    minY: Math.min(a.minY, c.minY),
    maxX: Math.max(a.maxX, c.maxX),
    maxY: Math.max(a.maxY, c.maxY),
  }));
  const height = box.maxY - box.minY;
  const n = Math.ceil(height / step - 1e-9);
  const rows: [number, number][][] = [];
  const ys: number[] = [];
  for (let k = 1; k < n; k++) {
    const y = box.minY + (height * k) / n;
    const xs: number[] = [];
    for (const loop of walls) {
      for (let i = 0; i + 1 < loop.length; i++) {
        const [ax, ay] = loop[i]!;
        const [bx, by] = loop[i + 1]!;
        if (ay <= y !== by <= y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    }
    xs.sort((a, b) => a - b);
    const row: [number, number][] = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      if (xs[i + 1]! - xs[i]! > 1e-3) row.push([xs[i]!, xs[i + 1]!]);
    }
    rows.push(row);
    ys.push(y);
  }
  const used = rows.map((row) => row.map(() => false));
  const free = (a: Pt, b: Pt) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.max(1, Math.ceil(len / field.cell));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const at: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (fieldAt(field, back(at)) < reach - 1.5 * field.cell) return false;
    }
    return true;
  };
  const chains: Pt[][] = [];
  rows.forEach((row, r0) =>
    row.forEach((_, s0) => {
      if (used[r0]![s0]) return;
      const chain: Pt[] = [];
      let r = r0;
      let s = s0;
      let forward = true;
      for (;;) {
        used[r]![s] = true;
        const [x0, x1] = rows[r]![s]!;
        const y = ys[r]!;
        chain.push(forward ? [x0, y] : [x1, y], forward ? [x1, y] : [x0, y]);
        const end = chain[chain.length - 1]!;
        const next = rows[r + 1];
        if (!next) break;
        const k = next.findIndex(
          ([a, b], i) =>
            !used[r + 1]![i] &&
            a < x1 &&
            b > x0 &&
            free(end, forward ? [b, ys[r + 1]!] : [a, ys[r + 1]!]),
        );
        if (k < 0) break;
        r += 1;
        s = k;
        forward = !forward;
      }
      chains.push(chain);
    }),
  );
  return angle ? chains.map((chain) => chain.map(back)) : chains;
}

/**
 * Estlcam Peel: the tool never cuts at full width. It enters on a ring at the centre of the
 * largest circle that fits, spirals out to that circle, then follows the centre line of the
 * pocket (its ridge, into every corner) on arcs whose cut is at most `step` wide. Each arc cuts
 * only where material is left. A move between arcs stays down where the tool passes only cleared
 * area; otherwise the next arc is a new path. `first` is the distance of the tool centre from
 * the outline (tool radius plus allowance). Null when the pocket is too narrow to peel.
 */
function peelPaths(
  field: RegionField,
  first: number,
  r: number,
  step: number,
): { ring: Pt[]; chains: Pt[][] } | null {
  const { d, w, h, ox, oy, cell } = field;
  const allowance = first - r;
  const cleared = new Uint8Array(w * h);
  const at = (x: number, y: number) => {
    const i = Math.round((x - ox) / cell);
    const j = Math.round((y - oy) / cell);
    return i < 0 || j < 0 || i >= w || j >= h ? -1 : j * w + i;
  };
  /** No material to cut here: cleared, outside the pocket or in the finishing allowance. */
  const free = (x: number, y: number) => {
    const k = at(x, y);
    return k < 0 || cleared[k] === 1 || d[k]! < allowance + cell;
  };
  const clear = (cx: number, cy: number, radius: number) => {
    const i0 = Math.max(0, Math.floor((cx - radius - ox) / cell));
    const i1 = Math.min(w - 1, Math.ceil((cx + radius - ox) / cell));
    const j0 = Math.max(0, Math.floor((cy - radius - oy) / cell));
    const j1 = Math.min(h - 1, Math.ceil((cy + radius - oy) / cell));
    const r2 = (radius + cell / 2) ** 2;
    for (let j = j0; j <= j1; j++) {
      const y = oy + j * cell - cy;
      for (let i = i0; i <= i1; i++) {
        const x = ox + i * cell - cx;
        if (x * x + y * y <= r2) cleared[j * w + i] = 1;
      }
    }
  };
  /** Width of the cut at each of `n` angles of the circle of radius rho about (cx, cy). */
  const cut = (cx: number, cy: number, rho: number, n: number, cap: number) => {
    const out = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const a = (2 * Math.PI * k) / n;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      let t = 0;
      while (t <= cap && !free(cx + (rho + r - t) * ux, cy + (rho + r - t) * uy)) t += cell;
      out[k] = t;
    }
    return out;
  };
  // Points of a circle: about every half millimetre, at least every 10°.
  const samples = (rho: number) =>
    Math.min(720, Math.max(36, Math.ceil((2 * Math.PI * rho) / 0.5)));

  // Centre of the largest circle that fits.
  let best = -1;
  for (let k = 0; k < d.length; k++) if (best < 0 || d[k]! > d[best]!) best = k;
  const cx0 = ox + (best % w) * cell;
  const cy0 = oy + Math.floor(best / w) * cell;
  const rho0 = d[best]! - first;
  if (rho0 < 2 * cell) return null;

  // Entry ring, then a spiral out to the largest circle and once round it.
  const re = Math.min(rho0, Math.max(2 * cell, r / 2));
  const ringN = samples(re);
  const ring: Pt[] = [];
  for (let k = 0; k <= ringN; k++) {
    const a = (2 * Math.PI * k) / ringN;
    ring.push([cx0 + re * Math.cos(a), cy0 + re * Math.sin(a)]);
  }
  const spiral: Pt[] = [];
  const laps = (rho0 - re) / step;
  const total = Math.ceil(laps * samples(rho0));
  for (let k = 0; k <= total; k++) {
    const t = total ? k / total : 1;
    const a = 2 * Math.PI * laps * t;
    const rho = re + (rho0 - re) * t;
    spiral.push([cx0 + rho * Math.cos(a), cy0 + rho * Math.sin(a)]);
  }
  const lastA = 2 * Math.PI * laps;
  const n0 = samples(rho0);
  for (let k = 1; k <= n0; k++) {
    const a = lastA + (2 * Math.PI * k) / n0;
    spiral.push([cx0 + rho0 * Math.cos(a), cy0 + rho0 * Math.sin(a)]);
  }
  clear(cx0, cy0, rho0 + r);

  // Ridge: cells where the tool centre may go that are a crest of the field in some direction.
  const ridge = new Uint8Array(w * h);
  const eps = cell * 1e-3;
  const dirs = [1, w, w + 1, w - 1];
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const k = j * w + i;
      const v = d[k]!;
      if (v < first) continue;
      for (const e of dirs) {
        const a = d[k - e]!;
        const b = d[k + e]!;
        if (v >= a - eps && v >= b - eps && (v > a + eps || v > b + eps)) {
          ridge[k] = 1;
          break;
        }
      }
    }
  }
  ridge[best] = 1;

  const chains: Pt[][] = [spiral];
  const linkFree = (a: Pt, b: Pt) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / cell));
    for (let i = 0; i <= n; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / n;
      const y = a[1] + ((b[1] - a[1]) * i) / n;
      const k = at(x, y);
      if (k < 0 || d[k]! < first - 1.5 * cell) return false;
      for (let q = 0; q < 8; q++) {
        const ang = (q * Math.PI) / 4;
        const px = x + (r - cell) * Math.cos(ang);
        const py = y + (r - cell) * Math.sin(ang);
        const m = at(px, py);
        if (m >= 0 && cleared[m] !== 1 && d[m]! >= allowance + cell) return false;
      }
    }
    return true;
  };
  const emit = (k: number) => {
    const cx = ox + (k % w) * cell;
    const cy = oy + Math.floor(k / w) * cell;
    const rho = Math.max(0, d[k]! - first);
    const n = samples(rho);
    const width = cut(cx, cy, rho, n, cell);
    const on = Array.from(width, (t) => t > cell / 2);
    const point = (q: number): Pt => {
      const a = (2 * Math.PI * q) / n;
      return [cx + rho * Math.cos(a), cy + rho * Math.sin(a)];
    };
    const arcs: Pt[][] = [];
    if (on.every(Boolean)) {
      arcs.push(Array.from({ length: n + 1 }, (_, q) => point(q)));
    } else if (on.some(Boolean)) {
      // Runs of the circle that cut, one sample longer at each end, starting after a gap.
      const startGap = on.findIndex((x) => !x);
      let run: Pt[] = [];
      for (let q = 1; q <= n + 1; q++) {
        const idx = (startGap + q) % n;
        if (on[idx]) {
          if (!run.length) run.push(point(startGap + q - 1));
          run.push(point(startGap + q));
        } else if (run.length) {
          run.push(point(startGap + q));
          arcs.push(run);
          run = [];
        }
      }
      if (run.length > 1) arcs.push(run);
    }
    for (const arc of arcs) {
      const chain = chains[chains.length - 1]!;
      const end = chain[chain.length - 1]!;
      if (linkFree(end, arc[0]!)) chain.push(...arc);
      else chains.push(arc);
    }
    clear(cx, cy, rho + r);
  };
  /** Widest cut of the circle about ridge cell k, a little past `step` at most. */
  const width = (k: number) => {
    const rho = Math.max(0, d[k]! - first);
    const t = cut(ox + (k % w) * cell, oy + Math.floor(k / w) * cell, rho, 72, step + cell);
    let m = 0;
    for (const x of t) if (x > m) m = x;
    return m;
  };

  // Walk the ridge from the centre, depth first, in rings of neighbours.
  const seen = new Uint8Array(w * h);
  const near = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
  const walk = (start: number) => {
    const stack = [start];
    seen[start] = 1;
    let previous = -1;
    let good = -1;
    while (stack.length) {
      const k = stack.pop()!;
      const adjacent =
        previous < 0 ||
        (Math.abs((k % w) - (previous % w)) <= 1 &&
          Math.abs(Math.floor(k / w) - Math.floor(previous / w)) <= 1);
      if (!adjacent && good >= 0) {
        emit(good);
        good = -1;
      }
      previous = k;
      let e = width(k);
      if (e > step && good >= 0) {
        emit(good);
        good = -1;
        e = width(k);
      }
      if (e > step) emit(k);
      else if (e > cell) good = k;
      for (const o of near) {
        const m = k + o;
        if (m >= 0 && m < ridge.length && ridge[m] && !seen[m]) {
          seen[m] = 1;
          stack.push(m);
        }
      }
    }
    if (good >= 0) emit(good);
  };
  walk(best);
  // Parts of the ridge not joined to the centre, from the one nearest the cleared area.
  for (let k = 0; k < ridge.length; k++) if (ridge[k] && !seen[k]) walk(k);
  return { ring, chains: chains.filter((c) => c.length > 1) };
}

/**
 * Estlcam Peel from inside or outside: the tool starts where there is no material (inside the
 * holes of the pocket, or outside its outline) and works across the pocket in rings at the
 * stepover, each the same distance from that boundary, so each cuts one stepover wide. Rings
 * are cut open where the tool would come nearer than `first` to a wall that stays; those walls
 * get their pass after. Null when the pocket has no hole to start from (inside).
 */
function peelRings(
  loops: Pt[][],
  cell: number,
  first: number,
  r: number,
  step: number,
  from: 'inside' | 'outside',
): { rings: { points: Pt[]; closed: boolean }[]; walls: Pt[][] } | null {
  const [outer, ...holes] = loops;
  if (!outer || (from === 'inside' && !holes.length)) return null;
  // One grid for every field: a box round the pocket with room for the tool outside it.
  const b = bbox(outer);
  const pad = 2 * first + 4 * cell;
  const box: Pt[] = close([
    [b.minX - pad, b.minY - pad],
    [b.maxX + pad, b.minY - pad],
    [b.maxX + pad, b.maxY + pad],
    [b.minX - pad, b.maxY + pad],
  ]);
  // Distance from the air into the material, and into the air (negative).
  // Masks on one grid (the even-odd fill of [box, box, ...] is the inside of what follows).
  const inOuter = regionField([box, box, outer], cell);
  const inHoles = regionField([box, box, ...holes], cell);
  const { w, h } = inOuter;
  const n = w * h;
  const isAir = new Uint8Array(n);
  const isStay = new Uint8Array(n);
  const isMaterial = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const o = inOuter.d[k]! > 0;
    const hole = holes.length > 0 && inHoles.d[k]! > 0;
    isMaterial[k] = o && !hole ? 1 : 0;
    if (from === 'inside') {
      isAir[k] = hole ? 1 : 0;
      isStay[k] = o ? 0 : 1;
    } else {
      isAir[k] = o ? 0 : 1;
      isStay[k] = hole ? 1 : 0;
    }
  }
  const dist = (mask: Uint8Array, inverse: boolean) => {
    const sq = edt(mask, w, h, (set) => ((inverse ? !set : set) ? 0 : INF));
    return sq;
  };
  const toAirSq = dist(isAir, false);
  const inAirSq = dist(isAir, true);
  const staySq = dist(isStay, false);
  const signed = new Float32Array(n);
  const reachD = new Float32Array(n);
  let far = 0;
  for (let k = 0; k < n; k++) {
    const v = isAir[k] ? -Math.sqrt(inAirSq[k]!) * cell : Math.sqrt(toAirSq[k]!) * cell;
    signed[k] = v;
    if (isMaterial[k] && v > far) far = v;
    reachD[k] = Math.sqrt(staySq[k]!) * cell - cell / 2;
  }
  const reach: RegionField = { ...inOuter, d: reachD };
  const field: RegionField = { ...inOuter, d: signed };
  const levels: number[] = [];
  for (let t = step - r; t <= far - r + 1e-9; t += step) levels.push(t);
  const ok = (p: Pt) => fieldAt(reach, p) >= first - cell / 2;
  const rings: { points: Pt[]; closed: boolean }[] = [];
  for (const ringLoops of levelLoops(field, levels)) {
    for (const loop of ringLoops) {
      const pts = loop.slice(0, -1);
      const keep = pts.map(ok);
      if (keep.every(Boolean)) {
        rings.push({ points: loop, closed: true });
        continue;
      }
      if (!keep.some(Boolean)) continue;
      // Runs that stay clear of the walls, starting after a gap.
      const gap = keep.indexOf(false);
      let run: Pt[] = [];
      for (let q = 1; q <= pts.length; q++) {
        const i = (gap + q) % pts.length;
        if (keep[i]) run.push(pts[i]!);
        else if (run.length) {
          if (run.length > 1) rings.push({ points: run, closed: false });
          run = [];
        }
      }
      if (run.length > 1) rings.push({ points: run, closed: false });
    }
  }
  const walls = (levelLoops(reach, [first])[0] ?? []).filter((loop) => {
    // Not the loop round the grid box.
    const lb = bbox(loop);
    return lb.minX > b.minX - pad / 2 && lb.maxX < b.maxX + pad / 2;
  });
  return { rings, walls };
}

/** Share of the region's area a flat tool of radius r cannot reach when pocketing. */
function pocketLoss(field: RegionField, r: number): number {
  const centres = new Uint8Array(field.d.length);
  let any = false;
  for (let i = 0; i < centres.length; i++) {
    if (field.d[i]! >= r) {
      centres[i] = 1;
      any = true;
    }
  }
  if (!any) return 1;
  const sq = edt(centres, field.w, field.h, (centre) => (centre ? 0 : INF));
  const reach = (r + field.cell / 2) / field.cell;
  let covered = 0;
  for (let i = 0; i < centres.length; i++) {
    if (field.d[i]! > 0 && sq[i]! <= reach * reach) covered++;
  }
  return field.inside ? 1 - covered / field.inside : 0;
}

/** Typical stroke width: twice the median distance on the ridge (centre line) of the shape. */
function strokeWidth(field: RegionField): number {
  const { d, w, h, cell } = field;
  const ridge: number[] = [];
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const v = d[j * w + i]!;
      if (v <= cell) continue;
      if (
        v >= d[j * w + i - 1]! &&
        v >= d[j * w + i + 1]! &&
        v >= d[(j - 1) * w + i]! &&
        v >= d[(j + 1) * w + i]!
      )
        ridge.push(v);
    }
  }
  if (!ridge.length) return 2 * field.maxD;
  ridge.sort((a, b) => a - b);
  return 2 * ridge[Math.floor(ridge.length / 2)]!;
}

function cellSize(
  region: { minX: number; minY: number; maxX: number; maxY: number },
  fine: number,
) {
  const area = (region.maxX - region.minX + 1) * (region.maxY - region.minY + 1);
  // Keep each region below ~2.5 M cells.
  return Math.max(fine, Math.sqrt(area / 2_500_000));
}

const vSlope = (tool: ArtworkTool) => Math.tan((((tool.angleDeg ?? 90) / 2) * Math.PI) / 180);

/** Groove width at the surface for a tool cutting at `depth`. */
export function grooveWidth(tool: ArtworkTool, depth: number): number {
  if (tool.type !== 'v-bit' || !tool.angleDeg) return tool.diameterMm;
  return Math.min(tool.diameterMm, (tool.tipDiameterMm ?? 0) + 2 * depth * vSlope(tool));
}

/** V-bit depth at which the groove reaches `width` at the surface. */
export function vDepthForWidth(tool: ArtworkTool, width: number): number {
  return Math.max(0, (width - (tool.tipDiameterMm ?? 0)) / 2 / vSlope(tool));
}

// ---- toolpaths ---------------------------------------------------------------------------------

export interface ArtworkCutOptions {
  tool: ArtworkTool;
  depthMm: number;
  depthPerPassMm: number;
  stepoverPercent: number;
  modes: readonly RegionMode[];
  defaultMode: RegionMode;
  /** Depth for parts and cut-outs (stock + overcut into the spoilboard); null = no spoilboard. */
  throughDepthMm?: number | null;
  stockThicknessMm?: number;
  tabs?: TabSettings;
  /** Shape indexes in cutting order for parts and cut-outs; others follow by index. */
  partOrder?: readonly number[];
  /** Tab centres by hand: shape index to points in drawing coordinates (CAM-03). */
  tabPoints?: Readonly<Record<number, readonly Pt[]>>;
  /** Where a shape's contours start: shape index to a point in drawing coordinates. */
  startPoints?: Readonly<Record<number, readonly Pt[]>>;
  /**
   * Depth per shape index (engraving modes; V-carve: the depth cap). Shapes without one use
   * `depthMm`; a copy without one uses its source shape's.
   */
  regionDepthMm?: Readonly<Record<number, number>>;
  /** Tab settings per shape index (through modes); missing fields come from `tabs`. */
  regionTabs?: Readonly<Record<number, Partial<TabSettings>>>;
  /**
   * Finishing allowance (Estlcam "Schlichten"): the walls of parts, cut-outs, holes and pockets
   * are first cut this much away from the line, then a finishing pass cuts them to size at full
   * depth. 0 = no finishing pass.
   */
  finishMm?: number;
  /** Finishing allowance per shape index; missing ones use `finishMm`. */
  regionFinishMm?: Readonly<Record<number, number>>;
  /**
   * Depth where the cut of a shape starts, below the stock top (Estlcam "Starttiefe"): a pocket or
   * hole at the bottom of another pocket. Its depth is counted from there.
   */
  regionStartDepthMm?: Readonly<Record<number, number>>;
  /**
   * Pocketing strategy per shape index (Estlcam "Ausräumstrategie"): linear clears the pocket in
   * parallel lines and then runs along the wall; parallel (the default) in offset rings.
   */
  regionPocketing?: Readonly<Record<number, PocketStrategy>>;
  /** Thread variant per shape index; missing = inside right-hand. */
  regionThread?: Readonly<Record<number, ThreadKind>>;
  /**
   * Chamfer width per shape index (Estlcam Fase): the top edge is cut off this wide with a V-bit.
   * Only the shapes in `chamferOnly` are chamfered, in the job of their chamfer tool.
   */
  regionChamferMm?: Readonly<Record<number, number>>;
  /** Shapes this job only chamfers: their own cut belongs to the job of another tool. */
  chamferOnly?: readonly number[];
  /**
   * Finishing tool per object (Estlcam: the Tool next to Schlichten): shapes this job roughs while
   * another tool finishes them; their finishing pass is left out here.
   */
  finishElsewhere?: readonly number[];
  /** Shapes this job only finishes: the roughing is done by another tool. */
  finishOnly?: readonly number[];
  /**
   * Pocketing tool (Estlcam Räumwerkzeug), by shape index: the diameter of the bigger tool that
   * cleared the pocket first. This job only cuts what that tool could not reach.
   */
  restAfterMm?: Readonly<Record<number, number>>;
  /** Pockets this job clears as their pocketing tool: the finishing pass is left to the object tool. */
  pocketOnly?: readonly number[];
  /** Engraving side per shape index (outline mode); missing = on the line. */
  regionSide?: Readonly<Record<number, EngraveSide>>;
  /** Engraving side per open line (by index); missing = on the line. */
  lineSides?: Readonly<Record<number, EngraveSide>>;
  /** Shapes cut along their outer outline only: their holes are neither cut nor kept. */
  outerOnly?: readonly number[];
  /** Open lines of the drawing (by index) that are not engraved. */
  skipLines?: readonly number[];
  /** Own depth per open line (by index); missing ones use `depthMm`. */
  lineDepthMm?: Readonly<Record<number, number>>;
  /**
   * Start point of an open line (Estlcam Startpunkt), by line index: the end nearest to the
   * point. Such a line is cut from there on every pass; without one the passes alternate.
   */
  lineStarts?: Readonly<Record<number, Pt>>;
  /** Spacing of the floor passes of a V-carve below its depth cap; omitted: chosen by the CAM. */
  vcarveFloorStepMm?: number;
  /**
   * Lead-in points (Estlcam "Anfahrpunkt"), by shape index: the tool goes down there and cuts
   * straight to the start of the shape's contour nearest to the point.
   */
  leadPoints?: Readonly<Record<number, readonly Pt[]>>;
  /**
   * Corner overcuts (Estlcam "Freifräsen"), by shape index: inside corners of the drawing in
   * drawing coordinates. The tool runs into each corner along its bisector until its edge
   * reaches the sharp corner, so a square counterpart fits.
   */
  cornerOvercuts?: Readonly<Record<number, readonly Pt[]>>;
}

/** The finishing allowance of a shape: its own, its source's (copies), or the job's. */
export function finishFor(
  region: { index: number; copyOf?: number },
  options: Pick<ArtworkCutOptions, 'finishMm' | 'regionFinishMm'>,
): number {
  return Math.max(0, regionSetting(options.regionFinishMm, region) ?? options.finishMm ?? 0);
}

/**
 * A negative finishing allowance (Estlcam: negative "Schlichten") takes that much more material
 * off every wall: pockets, holes and cut-outs get bigger, parts smaller. Returns the amount (≥ 0).
 */
export function oversizeFor(
  region: { index: number; copyOf?: number },
  options: Pick<ArtworkCutOptions, 'finishMm' | 'regionFinishMm'>,
): number {
  return Math.max(0, -(regionSetting(options.regionFinishMm, region) ?? options.finishMm ?? 0));
}

/** The shape with its walls moved `amount` mm into the material the mode keeps. */
function oversized(region: ArtworkRegion, mode: RegionMode, amount: number): ArtworkRegion {
  const removes = mode === 'pocket' || mode === 'cutout' || mode === 'circle-pocket';
  const keeps = mode === 'part' || mode === 'part-open';
  if (amount <= 0 || (!removes && !keeps)) return region;
  const grow = removes ? amount : -amount;
  const loops = region.loops.map((loop, i) => {
    const moved = offsetLoop(loop, i === 0 ? grow : -grow);
    return (
      moved.reduce<Pt[] | null>(
        (best, l) => (!best || Math.abs(signedArea(l)) > Math.abs(signedArea(best)) ? l : best),
        null,
      ) ?? loop
    );
  });
  return { ...region, loops, ...bbox(loops[0]!) };
}

/** A shape's own setting, else the setting of the shape it was copied from. */
export function regionSetting<T>(
  map: Readonly<Record<number, T>> | undefined,
  region: { index: number; copyOf?: number },
): T | undefined {
  return map?.[region.index] ?? (region.copyOf !== undefined ? map?.[region.copyOf] : undefined);
}

/** The depth that applies to a shape: its own, its source's (copies), or the job's. */
export function depthFor(
  region: { index: number; copyOf?: number },
  options: Pick<ArtworkCutOptions, 'depthMm' | 'regionDepthMm'>,
): number {
  return regionSetting(options.regionDepthMm, region) ?? options.depthMm;
}

/** The tab settings that apply to a shape: its own fields over the job's. */
export function tabsFor(
  region: { index: number; copyOf?: number },
  options: Pick<ArtworkCutOptions, 'tabs' | 'regionTabs'>,
): TabSettings | undefined {
  const own = regionSetting(options.regionTabs, region);
  if (!own) return options.tabs;
  return { ...(options.tabs ?? { count: 0, widthMm: 0, heightMm: 0 }), ...own };
}

/**
 * Turns a closed loop so it starts at the point on it nearest to `at`, which may lie inside a
 * segment (Estlcam `Anfahroptimierung`). No change without a point.
 */
/**
 * A tool path loop with corner overcuts: at the vertex of the loop next to each drawing corner
 * the tool goes out along the bisector until its edge touches the corner, and back. A vertex
 * closer than the tool radius (an outside corner) or far away (a blunt corner or no corner of
 * this loop) is left alone.
 */
export function overcutLoop(loop: Pt[], corners: readonly Pt[] | undefined, r: number): Pt[] {
  if (!corners?.length || loop.length < 3) return loop;
  const closes = loop.length > 1 && samePoint(loop[0]!, loop[loop.length - 1]!);
  const ring = closes ? loop.slice(0, -1) : loop.slice();
  const out = new Map<number, Pt>();
  for (const c of corners) {
    let best = -1;
    let dist = Infinity;
    ring.forEach((v, i) => {
      const d = Math.hypot(v[0] - c[0], v[1] - c[1]);
      if (d < dist) [best, dist] = [i, d];
    });
    // An inside corner of 30° or more puts the tool centre at r / sin(θ / 2) ≤ 3.9 r from it.
    if (best < 0 || dist <= r * 1.001 || dist > r * 4) continue;
    const v = ring[best]!;
    const k = r / dist;
    out.set(best, [c[0] + (v[0] - c[0]) * k, c[1] + (v[1] - c[1]) * k]);
  }
  if (!out.size) return loop;
  const next: Pt[] = [];
  ring.forEach((v, i) => {
    next.push(v);
    const t = out.get(i);
    if (t) next.push(t, v);
  });
  // A loop that starts in an overcut corner ends there: the move out comes first.
  if (closes) next.push(next[0]!);
  return next;
}

/** Estlcam's four thread buttons: inside or outside, right- or left-hand. */
export type ThreadKind = 'inside-right' | 'inside-left' | 'outside-right' | 'outside-left';
export const THREAD_KINDS: readonly ThreadKind[] = [
  'inside-right',
  'inside-left',
  'outside-right',
  'outside-left',
];

export interface ThreadPath {
  radiusMm: number;
  pitchMm: number;
  outside?: boolean;
  left?: boolean;
}

/** How a pocket is cleared: Estlcam Linear or Parallel. */
/**
 * Side of an engraving (Estlcam Gravur rechts, links): the tool runs beside the line, its edge on
 * the line, right or left as seen in the direction the line was drawn. Missing: on the line.
 */
export type EngraveSide = 'left' | 'right';
export const ENGRAVE_SIDES: readonly EngraveSide[] = ['left', 'right'];

/**
 * An open line moved sideways by `d` mm: left of its direction for d > 0, right for d < 0.
 * Outside corners get an arc round the drawn corner, inside corners meet where both moved
 * segments cross.
 */
export function offsetOpenLine(line: readonly Pt[], d: number): Pt[] {
  const pts = line.filter(
    (p, i) => i === 0 || Math.hypot(p[0] - line[i - 1]![0], p[1] - line[i - 1]![1]) > 1e-9,
  );
  if (pts.length < 2 || d === 0) return [...pts];
  const dirs = pts.slice(1).map((b, i) => {
    const a = pts[i]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as const;
  });
  const shift = (p: Pt, dir: readonly [number, number]): Pt => [
    p[0] - dir[1] * d,
    p[1] + dir[0] * d,
  ];
  const out: Pt[] = [shift(pts[0]!, dirs[0]!)];
  for (let i = 1; i < pts.length - 1; i++) {
    const v = pts[i]!;
    const a = dirs[i - 1]!;
    const b = dirs[i]!;
    const cross = a[0] * b[1] - a[1] * b[0];
    const endA = shift(v, a);
    const startB = shift(v, b);
    if (Math.abs(cross) < 1e-9) {
      out.push(endA);
    } else if (cross * d < 0) {
      // Outside corner: an arc of radius |d| round the drawn corner.
      const a0 = Math.atan2(endA[1] - v[1], endA[0] - v[0]);
      let a1 = Math.atan2(startB[1] - v[1], startB[0] - v[0]);
      if (cross < 0) while (a1 > a0) a1 -= 2 * Math.PI;
      else while (a1 < a0) a1 += 2 * Math.PI;
      const steps = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 18)));
      for (let k = 0; k <= steps; k++) {
        const t = a0 + ((a1 - a0) * k) / steps;
        out.push([v[0] + Math.abs(d) * Math.cos(t), v[1] + Math.abs(d) * Math.sin(t)]);
      }
    } else {
      // Inside corner: where the two moved segments cross.
      const t = ((startB[0] - endA[0]) * b[1] - (startB[1] - endA[1]) * b[0]) / cross;
      out.push([endA[0] + a[0] * t, endA[1] + a[1] * t]);
    }
  }
  out.push(shift(pts[pts.length - 1]!, dirs[dirs.length - 1]!));
  return out;
}

/**
 * A closed loop moved to one side of its drawn direction by the tool radius, in that direction.
 * Empty when the loop is too small for the tool on that side.
 */
export function sideLoops(loop: Pt[], side: EngraveSide, r: number): Pt[][] {
  const ccw = signedArea(loop) > 0;
  // Left of a counter-clockwise loop is its inside (replayed: right of it is outside).
  const inward = (side === 'left') === ccw;
  const moved = offsetLoop(loop, inward ? -r : r);
  return ccw ? moved : moved.map((l) => [...l].reverse());
}

/**
 * The contour toolpaths of one object as closed loops (Estlcam: Toolpath to drawing): each loop
 * moved by the tool radius to the side the tool runs on. Pockets give their wall path, not the
 * clearing rings, as in Estlcam. Null for operations without a contour path.
 */
export function toolpathContours(
  region: ArtworkRegion,
  mode: RegionMode,
  r: number,
  side?: EngraveSide,
): Pt[][] | null {
  const [outer, ...holes] = region.loops;
  if (!outer) return [];
  if (mode === 'outline') {
    return region.loops.flatMap((l) => (side ? sideLoops(l, side, r) : [l]));
  }
  // Grows the outer loop for a part, shrinks it for a cut-out or pocket; holes the other way.
  const grow =
    mode === 'part' || mode === 'part-open'
      ? 1
      : mode === 'cutout' || mode === 'pocket' || mode === 'circle-pocket'
        ? -1
        : 0;
  if (!grow) return null;
  return [...offsetLoop(outer, grow * r), ...holes.flatMap((h) => offsetLoop(h, -grow * r))];
}

/** Operations with a finishing pass when they have a finishing allowance (Estlcam Schlichten). */
export const FINISH_MODES: readonly RegionMode[] = [
  'part',
  'part-open',
  'cutout',
  'pocket',
  'circle-pocket',
];

/**
 * Operations whose edges can be chamfered with a V-bit. Estlcam also chamfers drilled holes with
 * their own tool; Envisix does not yet.
 */
export const CHAMFER_MODES: readonly RegionMode[] = [
  'part',
  'part-open',
  'cutout',
  'pocket',
  'circle-pocket',
];

/**
 * Chamfer (Estlcam Fase): a V-bit runs along the edge in the waste, its tip just at the wall, so
 * deep that the cone cuts the top edge off `width` mm wide. Outside the outline of a part and inside
 * its holes; inside holes, cutouts and pockets.
 */
function chamferAt(
  region: ArtworkRegion,
  mode: RegionMode,
  stage: number,
  options: ArtworkCutOptions,
  paths: ArtworkPath[],
  diagnostics: ArtworkDiagnostic[],
) {
  const width = regionSetting(options.regionChamferMm, region) ?? 0;
  if (!(width > 0)) return;
  const { tool } = options;
  const name = `Shape ${region.index + 1}`;
  if (tool.type !== 'v-bit' || !tool.angleDeg) {
    diagnostics.push({
      severity: 'error',
      code: 'CHAMFER_NEEDS_VBIT',
      message: `${name} has a chamfer but its chamfer tool is not a V-bit: choose a V-bit with its angle set`,
      region: region.index,
    });
    return;
  }
  if (!CHAMFER_MODES.includes(mode)) {
    diagnostics.push({
      severity: 'warning',
      code: 'CHAMFER_NOT_POSSIBLE',
      message: `${name}: only parts, holes and pockets can be chamfered`,
      region: region.index,
    });
    return;
  }
  const slope = Math.tan(((tool.angleDeg / 2) * Math.PI) / 180);
  const tip = (tool.tipDiameterMm ?? 0) / 2;
  const depthMm = width / slope;
  if (options.stockThicknessMm !== undefined && depthMm > options.stockThicknessMm) {
    diagnostics.push({
      severity: 'warning',
      code: 'CHAMFER_TOO_DEEP',
      message: `${name}: the chamfer needs ${fmt(depthMm)} mm, more than the ${fmt(options.stockThicknessMm)} mm stock`,
      region: region.index,
    });
  }
  if (tool.diameterMm / 2 < tip + width) {
    diagnostics.push({
      severity: 'warning',
      code: 'CHAMFER_INCOMPLETE',
      message: `${name} will be chamfered incompletely: the V-bit is narrower than ${fmt(2 * (tip + width))} mm`,
      region: region.index,
    });
  }
  const part = mode === 'part' || mode === 'part-open';
  region.loops.forEach((loop, i) => {
    const outward = part ? i === 0 : i > 0;
    const moved = tip > 0 ? offsetLoop(loop, outward ? tip : -tip) : [loop];
    for (const l of moved) {
      paths.push({
        points: l,
        closed: true,
        depthMm,
        stage,
        singlePass: false,
        region: region.index,
      });
    }
  });
}

/**
 * Pocketing strategies (Estlcam's list): Linear along the longer side, Linear at a fixed angle
 * (Estlcam counts it clockwise: 45° falls to the right, `linear-m45` is −45° and rises),
 * Parallel rings and Peel.
 */
export const POCKET_STRATEGIES = [
  'linear',
  'linear-0',
  'linear-90',
  'linear-45',
  'linear-m45',
  'parallel',
  'peel',
  'peel-inside',
  'peel-outside',
  'halfpipe',
] as const;
export type PocketStrategy = (typeof POCKET_STRATEGIES)[number];

/** Direction of the lines of a Linear pocket in the drawing (radians, counter-clockwise). */
function linearAngle(strategy: PocketStrategy, walls: Pt[][]): number {
  if (strategy === 'linear-90') return Math.PI / 2;
  if (strategy === 'linear-45') return -Math.PI / 4;
  if (strategy === 'linear-m45') return Math.PI / 4;
  if (strategy === 'linear-0' || !walls.length) return 0;
  // Plain Linear runs along the longer side, so there are fewer lines (replayed in the lab).
  const b = walls.map(bbox).reduce((a, c) => ({
    minX: Math.min(a.minX, c.minX),
    minY: Math.min(a.minY, c.minY),
    maxX: Math.max(a.maxX, c.maxX),
    maxY: Math.max(a.maxY, c.maxY),
  }));
  return b.maxY - b.minY > b.maxX - b.minX + 1e-9 ? Math.PI / 2 : 0;
}

/** Estlcam "Automatic → Add corner overcuts": the range of corner angles that get one. */
export interface AutoOvercutSettings {
  minAngleDeg: number;
  maxAngleDeg: number;
}

/** Objects whose corners can take an overcut (Estlcam: parts, holes and pockets). */
export const OVERCUT_MODES: readonly RegionMode[] = ['part', 'part-open', 'cutout', 'pocket'];

/**
 * The corners Estlcam's automatic overcuts pick (replayed in the lab): on each of `shapes`, every
 * corner the tool cannot reach, so one that points into the material, whose angle lies between
 * the minimum and the maximum. A square hole gets all four, the outer corners of a part none.
 */
export function autoOvercutCorners(
  geometry: ArtworkGeometry,
  modes: readonly (RegionMode | undefined)[],
  defaultMode: RegionMode,
  shapes: readonly number[],
  settings: AutoOvercutSettings,
): Record<number, Pt[]> {
  const out: Record<number, Pt[]> = {};
  for (const region of geometry.regions) {
    if (!shapes.includes(region.index)) continue;
    const mode = modes[region.index] ?? defaultMode;
    if (!OVERCUT_MODES.includes(mode)) continue;
    const corners: Pt[] = [];
    region.loops.forEach((loop, l) => {
      // Points closer than a micrometre count as one, the closing point too.
      const near = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
      const ring = loop.filter((p, i) => i === 0 || !near(p, loop[i - 1]!));
      while (ring.length > 1 && near(ring[0]!, ring[ring.length - 1]!)) ring.pop();
      if (ring.length < 3) return;
      // The tool runs inside holes, cut-outs and pockets, outside the outline of a part.
      const toolInside = l > 0 || (mode !== 'part' && mode !== 'part-open');
      ring.forEach((v, i) => {
        const a = ring[(i + ring.length - 1) % ring.length]!;
        const b = ring[(i + 1) % ring.length]!;
        const la = Math.hypot(a[0] - v[0], a[1] - v[1]);
        const lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
        if (la < 1e-9 || lb < 1e-9) return;
        const ua: Pt = [(a[0] - v[0]) / la, (a[1] - v[1]) / la];
        const ub: Pt = [(b[0] - v[0]) / lb, (b[1] - v[1]) / lb];
        const cos = Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1]));
        const angle = (Math.acos(cos) * 180) / Math.PI;
        if (angle < settings.minAngleDeg || angle > settings.maxAngleDeg) return;
        const bx = ua[0] + ub[0];
        const by = ua[1] + ub[1];
        const len = Math.hypot(bx, by);
        if (len < 1e-9) return;
        // The wedge between the two edges must be on the tool side: then the corner points
        // into the material and the round tool leaves material in it.
        const probe: Pt = [v[0] + (bx / len) * 1e-3, v[1] + (by / len) * 1e-3];
        if (pointInPolygon(probe, ring) !== toolInside) return;
        corners.push([Math.round(v[0] * 100) / 100, Math.round(v[1] * 100) / 100]);
      });
    });
    out[region.index] = corners;
  }
  return out;
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

export function startLoopAt(loop: Pt[], at: Pt | undefined): Pt[] {
  if (!at || loop.length < 4) return loop;
  return loopFrom(loop, arcPositionOf(loop, at));
}

export function artworkToolpaths(
  geometry: ArtworkGeometry,
  options: ArtworkCutOptions,
): { paths: ArtworkPath[]; diagnostics: ArtworkDiagnostic[] } {
  const { tool } = options;
  const paths: ArtworkPath[] = [];
  const diagnostics: ArtworkDiagnostic[] = [];
  const vbit = tool.type === 'v-bit' && Boolean(tool.angleDeg);
  const r = tool.diameterMm / 2;

  /** Islands (Estlcam "Insel"): shapes that stay standing inside the pocket around them. */
  const islands = geometry.regions.filter(
    (r) => (options.modes[r.index] ?? options.defaultMode) === 'island',
  );
  const withIslands = (region: ArtworkRegion): Pt[][] => {
    const outer = region.loops[0];
    if (!outer || !islands.length) return region.loops;
    const inside = islands.filter(
      (i) => i.index !== region.index && i.loops[0] && pointInPolygon(i.loops[0][0]!, outer),
    );
    return inside.length ? [...region.loops, ...inside.flatMap((i) => i.loops)] : region.loops;
  };

  const skipLines = new Set(options.skipLines ?? []);
  geometry.lines.forEach((line, i) => {
    if (skipLines.has(i) || line.length < 2) return;
    if (tool.type === 'thread-mill') {
      diagnostics.push({
        severity: 'error',
        code: 'THREAD_MILL_ONLY_THREADS',
        message: `Line ${i + 1}: a thread mill cuts threads only; engrave the line with another tool`,
      });
      return;
    }
    const at = options.lineStarts?.[i];
    const first = line[0]!;
    const last = line[line.length - 1]!;
    const fromEnd =
      at &&
      Math.hypot(last[0] - at[0], last[1] - at[1]) < Math.hypot(first[0] - at[0], first[1] - at[1]);
    const side = options.lineSides?.[i];
    const cut = side && !vbit ? offsetOpenLine(line, side === 'left' ? r : -r) : line;
    paths.push({
      points: fromEnd ? [...cut].reverse() : cut,
      closed: false,
      depthMm: options.lineDepthMm?.[i] ?? options.depthMm,
      stage: 0,
      singlePass: false,
      object: `l${i}`,
      ...(at ? { fixedStart: true } : {}),
    });
  });
  // Start depth (Estlcam "Starttiefe"): the paths of a shape added since `mark` begin that deep.
  let mark = paths.length;
  let startDepth = 0;
  /** The shape every path belongs to, for the cleared depth below. */
  const owner = new Map<ArtworkPath, { region: ArtworkRegion; mode: RegionMode }>();
  let current: { region: ArtworkRegion; mode: RegionMode } | null = null;
  const lowerSince = () => {
    if (current) {
      for (const p of paths.slice(mark)) {
        owner.set(p, current);
        p.object = `s${current.region.index}`;
      }
    }
    if (startDepth === 0) return;
    for (const p of paths.slice(mark)) {
      p.depthMm += startDepth;
      p.startDepthMm = startDepth;
      if (p.rampFromMm !== undefined) p.rampFromMm += startDepth;
    }
  };
  const outerOnly = new Set(options.outerOnly ?? []);
  const chamferOnly = new Set(options.chamferOnly ?? []);
  const partOptions = options.partOrder?.length
    ? options
    : { ...options, partOrder: shortestPartOrder(geometry, options) };
  for (const drawn of geometry.regions) {
    lowerSince();
    mark = paths.length;
    const mode = options.modes[drawn.index] ?? options.defaultMode;
    const outline =
      outerOnly.has(drawn.index) && drawn.loops.length > 1
        ? { ...drawn, loops: drawn.loops.slice(0, 1) }
        : drawn;
    const region = oversized(outline, mode, oversizeFor(outline, options));
    current = { region, mode };
    startDepth =
      THROUGH_MODES.includes(mode) || vbit
        ? 0
        : (regionSetting(options.regionStartDepthMm, region) ?? 0);
    // Each shape may have its own depth (per object, like a CAM object's milling depth).
    const depthMm = depthFor(region, options);
    const base = (region.index + 1) * 1e7;
    // An island is not cut; it stays standing inside the pocket around it (Estlcam "Insel").
    if (mode === 'skip' || mode === 'island') continue;
    if (chamferOnly.has(region.index)) {
      chamferAt(region, mode, base, options, paths, diagnostics);
      continue;
    }
    if (mode === 'thread' || tool.type === 'thread-mill') {
      threadAt(region, mode, depthMm, base, options, paths, diagnostics);
      continue;
    }
    if (THROUGH_MODES.includes(mode)) {
      cutOut(region, mode, partOptions, paths, diagnostics);
      continue;
    }
    if (mode === 'drill') {
      // A round hole drilled at the centre of the shape, with the tool diameter as hole diameter.
      if (vbit) {
        diagnostics.push({
          severity: 'error',
          code: 'DRILL_NEEDS_END_MILL',
          message: `Shape ${region.index + 1}: drilling needs a flat tool, not a V-bit`,
          region: region.index,
        });
        continue;
      }
      const w = region.maxX - region.minX;
      const h = region.maxY - region.minY;
      if (Math.max(w, h) > tool.diameterMm * 1.25 || Math.max(w, h) > Math.min(w, h) * 1.25) {
        diagnostics.push({
          severity: 'warning',
          code: 'DRILL_SHAPE_MISMATCH',
          message: `Shape ${region.index + 1} is ${fmt(w)} × ${fmt(h)} mm: drilling makes a round hole of ${fmt(tool.diameterMm)} mm. Use Pocket or Part for other sizes`,
          region: region.index,
        });
      }
      paths.push({
        points: [[(region.minX + region.maxX) / 2, (region.minY + region.maxY) / 2]],
        closed: false,
        depthMm,
        stage: base,
        singlePass: false,
        drill: true,
      });
      continue;
    }
    if (mode === 'circle-pocket') {
      circlePocket(region, depthMm, startDepth, base, options, paths, diagnostics);
      continue;
    }
    if (mode === 'outline') {
      const start = options.startPoints?.[region.index]?.[0];
      const side = vbit ? undefined : regionSetting(options.regionSide, region);
      const loops = side ? region.loops.flatMap((l) => sideLoops(l, side, r)) : region.loops;
      if (side && loops.length < region.loops.length) {
        diagnostics.push({
          severity: 'warning',
          code: 'ENGRAVE_SIDE_TOO_TIGHT',
          message: `Shape ${region.index + 1}: a contour is too small for the tool on the ${side} side and is not engraved`,
          region: region.index,
        });
      }
      for (const loop of loops) {
        paths.push({
          points: startLoopAt(loop, start),
          closed: true,
          depthMm,
          stage: base,
          singlePass: false,
          region: region.index,
          ...(start ? { fixedStart: true } : {}),
        });
      }
      continue;
    }
    if (mode === 'vcarve' && !vbit) {
      diagnostics.push({
        severity: 'error',
        code: 'VCARVE_NEEDS_VBIT',
        message: `Shape ${region.index + 1}: V-carving needs a V-bit with its angle set`,
        region: region.index,
      });
      continue;
    }
    if (vbit) {
      // V-carve (pocket with a V-bit = V-carve capped at the pocket depth).
      const k = vSlope(tool);
      const tip = tool.tipDiameterMm ?? 0;
      const field = regionField(withIslands(region), cellSize(region, 0.04));
      // Level spacing keeps the ridges between neighbouring passes below ~0.05 mm.
      const step = Math.min(0.25, Math.max(field.cell, 2 * k * 0.05));
      // Beyond the depth cap the bit clears a flat bottom: there the spacing is the stepover of
      // the tool (Estlcam Räumzustellung), else it keeps the ridges between neighbouring grooves
      // below ~0.15 mm.
      // The cone cuts no deeper than its own height (Estlcam, replayed: a 3 mm 90° bit carves an
      // 8 mm wide shape 1.5 mm deep and clears the floor there).
      const cone = (tool.diameterMm - tip) / 2 / k;
      const deep = Math.min(depthMm, cone);
      const cap = tip / 2 + deep * k;
      const flatStep = Math.max(step, options.vcarveFloorStepMm ?? tip + 2 * k * 0.15);
      // The V up to the depth cap in close rings.
      const distances: number[] = [];
      for (
        let level = tip / 2 + step;
        level < cap - 1e-9 && level <= field.maxD + 1e-9;
        level += step
      )
        distances.push(level);
      // Beyond it a flat floor, cleared first as in Estlcam's preview: Linear lines along the
      // longer side at the floor stepover, then once round the floor's wall, then the V.
      const floorWalls = field.maxD >= cap ? (levelLoops(field, [cap])[0] ?? []) : [];
      if (floorWalls.length) {
        const lines = linearChains(
          floorWalls,
          field,
          flatStep,
          cap,
          linearAngle('linear', floorWalls),
        );
        lines.forEach((points, l) =>
          paths.push({ points, closed: false, depthMm: deep, stage: base + l, singlePass: true }),
        );
        for (const loop of floorWalls)
          paths.push({
            points: loop,
            closed: true,
            depthMm: deep,
            stage: base + lines.length,
            singlePass: true,
          });
      }
      const after = base + 1e4;
      levelLoops(field, distances).forEach((loops, l) => {
        const depth = Math.min(deep, (distances[l]! - tip / 2) / k);
        for (const loop of loops) {
          paths.push({
            points: loop,
            closed: true,
            depthMm: depth,
            stage: after + l,
            singlePass: true,
          });
        }
      });
      if (distances.length === 0 && !floorWalls.length) {
        diagnostics.push({
          severity: 'warning',
          code: 'SHAPE_TOO_THIN',
          message: `Shape ${region.index + 1} is thinner than the V-bit tip and is not cut`,
          region: region.index,
        });
      }
      continue;
    }
    // Pocket with a flat end mill: offset contours from the inside out, per depth pass.
    const field = regionField(
      withIslands(region),
      cellSize(region, Math.max(0.03, tool.diameterMm / 40)),
    );
    const step = Math.max(field.cell, (tool.diameterMm * options.stepoverPercent) / 100);
    const allowance = finishFor(region, options);
    const corners = options.cornerOvercuts?.[region.index];
    const finishWall = (allowance > 0 ? (levelLoops(field, [r])[0] ?? []) : []).map((loop) =>
      overcutLoop(loop, corners, r),
    );
    const first = finishWall.length && r + allowance <= field.maxD ? r + allowance : r;
    const distances: number[] = [];
    for (let level = first; level <= field.maxD + 1e-9; level += step) distances.push(level);
    const levels = levelLoops(field, distances);
    // The wall pass at size runs into the overcut corners.
    if (first === r && levels[0])
      levels[0] = levels[0].map((loop) => overcutLoop(loop, corners, r));
    if (!levels.length) {
      diagnostics.push({
        severity: 'warning',
        code: 'POCKET_TOO_NARROW',
        message: `Shape ${region.index + 1} is narrower than the ${fmt(tool.diameterMm)} mm tool and is not cut`,
        region: region.index,
      });
      continue;
    }
    const loss = pocketLoss(field, r);
    if (loss > 0.1) {
      diagnostics.push({
        severity: 'warning',
        code: 'POCKET_DETAIL_LOST',
        message: `Shape ${region.index + 1}: ${Math.round(loss * 100)} % of its area is narrower than the ${fmt(tool.diameterMm)} mm tool and stays uncut`,
        region: region.index,
      });
    }
    // After a pocketing tool: only what it could not reach (Estlcam Räumwerkzeug).
    const bigDiameter = options.restAfterMm?.[region.index];
    const left = bigDiameter ? restFilter(field, bigDiameter / 2, r) : null;
    if (left) {
      for (let l = 0; l < levels.length; l++) levels[l] = levels[l]!.filter(left.loop);
    }
    const strategy = regionSetting(options.regionPocketing, region) ?? 'parallel';
    // Peel (Estlcam): the stepover stays under 45 % of the tool, as Estlcam limits it.
    const peel =
      strategy === 'peel'
        ? peelPaths(field, first, r, Math.min(step, tool.diameterMm * 0.45))
        : null;
    const rings =
      strategy === 'peel-inside' || strategy === 'peel-outside'
        ? peelRings(
            withIslands(region),
            field.cell,
            first,
            r,
            Math.min(step, tool.diameterMm * 0.45),
            strategy === 'peel-inside' ? 'inside' : 'outside',
          )
        : null;
    if ((strategy === 'peel-inside' || strategy === 'peel-outside') && !rings) {
      diagnostics.push({
        severity: 'warning',
        code: 'PEEL_NEEDS_HOLE',
        message: `Shape ${region.index + 1}: Peel from inside needs an island to start in; it is cleared with Parallel instead`,
        region: region.index,
      });
    }
    if (strategy === 'halfpipe') {
      // Estlcam Halfpipe: a half round floor whose radius is half the pocket width (the depth
      // follows from the width), roughed out in depth passes, then finished in rings that follow
      // the round at a close spacing. The tool never cuts below the round: a flat end mill
      // stops where its edge meets it, a ball end mill where its ball does.
      const R = field.maxD;
      const ball = tool.type === 'ball-end-mill';
      /** Depth of the round at distance d from the wall. */
      const round = (d: number) => (d <= 0 ? 0 : d >= R ? R : Math.sqrt(2 * R * d - d * d));
      /** Depth of the tool tip with its centre at distance l from the wall. */
      const tip = (l: number) => {
        if (!ball) return round(l - r);
        const c = R - l;
        const rr = R - r;
        return rr > Math.abs(c) ? Math.sqrt(rr * rr - c * c) + r : 0;
      };
      const rough = 0.3;
      const roughLevels = depthLevels(options.depthPerPassMm, R);
      roughLevels.forEach((z, p) => {
        // At depth z the tool centre stays where the round lies deeper than z everywhere under
        // it, plus a little for the finish.
        const lo = R - Math.sqrt(Math.max(0, R * R - z * z)) + r + rough;
        // From the centre out; the contours want rising levels.
        const at: number[] = [];
        for (let l = R; l >= lo - 1e-9; l -= step) at.unshift(l);
        let entered = false;
        levelLoops(field, at)
          .reverse()
          .forEach((loops, l) => {
            for (const loop of loops) {
              paths.push({
                points: loop,
                closed: true,
                depthMm: z,
                stage: base + p * 1e4 + l,
                singlePass: true,
                ...entry(entered ? 1 : 0, roughLevels[p - 1]),
              });
              entered = true;
            }
          });
      });
      const fine = Math.min(step, Math.max(field.cell * 2, R / 40));
      const at: number[] = [];
      for (let l = r; l <= R + 1e-9; l += fine) at.push(l);
      levelLoops(field, at).forEach((loops, l) => {
        // A grid cell nearer the wall: the rings are drawn to about a cell.
        const z = tip(at[l]! - field.cell);
        if (z <= 1e-3) return;
        for (const loop of loops) {
          paths.push({
            points: loop,
            closed: true,
            depthMm: Math.min(R, z),
            stage: base + 9e6 + l,
            singlePass: true,
          });
        }
      });
    } else if (rings) {
      const parts = left
        ? rings.rings.flatMap((ring) =>
            ring.closed
              ? left.loop(ring.points)
                ? [ring]
                : []
              : left.open(ring.points).map((points) => ({ points, closed: false })),
          )
        : rings.rings;
      depthLevels(options.depthPerPassMm, depthMm).forEach((depth, p) => {
        parts.forEach((ring, l) =>
          paths.push({
            points: ring.points,
            closed: ring.closed,
            depthMm: depth,
            stage: base + p * 1e4 + l,
            singlePass: true,
          }),
        );
        for (const loop of rings.walls) {
          paths.push({
            points: overcutLoop(loop, corners, r),
            closed: true,
            depthMm: depth,
            stage: base + p * 1e4 + parts.length,
            singlePass: true,
          });
        }
      });
    } else if (peel) {
      const walls = levels[0]!;
      const chains = left ? peel.chains.flatMap(left.open) : peel.chains;
      const ring = !left || left.loop(peel.ring) ? [peel.ring] : [];
      depthLevels(options.depthPerPassMm, depthMm).forEach((depth, p, all) => {
        for (const loop of ring) {
          paths.push({
            points: loop,
            closed: true,
            depthMm: depth,
            stage: base + p * 1e4,
            singlePass: true,
            ...entry(0, all[p - 1]),
          });
        }
        chains.forEach((points, l) =>
          paths.push({
            points,
            closed: false,
            depthMm: depth,
            stage: base + p * 1e4 + 1 + l,
            singlePass: true,
          }),
        );
        for (const loop of walls) {
          paths.push({
            points: loop,
            closed: true,
            depthMm: depth,
            stage: base + p * 1e4 + 1 + chains.length,
            singlePass: true,
          });
        }
      });
    } else if (strategy.startsWith('linear')) {
      // Estlcam Linear: lines across the pocket, joined where the tool can go straight on, then
      // once along the wall at each depth.
      const walls = levels[0]!;
      const all = linearChains(walls, field, step, first, linearAngle(strategy, walls));
      const chains = left ? all.flatMap(left.open) : all;
      depthLevels(options.depthPerPassMm, depthMm).forEach((depth, p) => {
        chains.forEach((points, l) =>
          paths.push({
            points,
            closed: false,
            depthMm: depth,
            stage: base + p * 1e4 + l,
            singlePass: true,
          }),
        );
        for (const loop of walls) {
          paths.push({
            points: loop,
            closed: true,
            depthMm: depth,
            stage: base + p * 1e4 + chains.length,
            singlePass: true,
          });
        }
      });
    } else
      depthLevels(options.depthPerPassMm, depthMm).forEach((depth, p, all) => {
        levels
          .slice()
          .reverse()
          .forEach((loops, l) => {
            for (const loop of loops) {
              paths.push({
                points: loop,
                closed: true,
                depthMm: depth,
                stage: base + p * 1e4 + l,
                singlePass: true,
                ...entry(l, all[p - 1]),
              });
            }
          });
      });
    // The finishing pass cuts the wall to size at full depth.
    if (first > r && strategy !== 'halfpipe') {
      for (const loop of finishWall) {
        paths.push({
          points: loop,
          closed: true,
          depthMm,
          stage: base + 9.9e6,
          singlePass: true,
          cutSide: 'inside',
          finish: true,
        });
      }
    }
  }
  lowerSince();
  // Finishing tool of its own: the roughing job leaves the finishing pass out, the finishing job
  // keeps only that pass.
  const elsewhere = new Set(
    [...(options.finishElsewhere ?? []), ...(options.pocketOnly ?? [])].map((i) => `s${i}`),
  );
  const finishOnly = new Set((options.finishOnly ?? []).map((i) => `s${i}`));
  if (elsewhere.size || finishOnly.size) {
    const keep = paths.filter((p) =>
      p.object && elsewhere.has(p.object)
        ? !p.finish
        : p.object && finishOnly.has(p.object)
          ? p.finish
          : true,
    );
    paths.splice(0, paths.length, ...keep);
  }
  if (!vbit) skipClearedDepth(paths, owner, islands, r);
  // Lead-in points: the contour of the shape whose start lies nearest to the point takes it; it
  // starts at the point of the contour nearest to the lead-in point unless a start was chosen.
  for (const [key, points] of Object.entries(options.leadPoints ?? {})) {
    const at = points[0];
    if (!at) continue;
    const own = paths.filter((p) => p.region === Number(key) && p.closed && !p.finish);
    const pick = own.reduce<ArtworkPath | undefined>((best, p) => {
      const d = (q: ArtworkPath) => Math.hypot(q.points[0]![0] - at[0], q.points[0]![1] - at[1]);
      return !best || d(p) < d(best) ? p : best;
    }, undefined);
    if (!pick) continue;
    if (!pick.fixedStart) {
      const turned = startLoopAt(pick.points, at);
      if (pick.tabs) {
        const length = pathLength(pick.points);
        const s = arcPositionOf(pick.points, at);
        pick.tabs = pick.tabs.map(([a, b]): [number, number] => {
          const from = (((a - s) % length) + length) % length;
          return [from, from + (b - a)];
        });
      }
      pick.points = turned;
      pick.fixedStart = true;
    }
    pick.leadFrom = [at[0], at[1]];
  }
  return { paths, diagnostics };
}

/**
 * Thread (Estlcam Gewinde, inside right-hand): at the centre of the shape, whose outline is the
 * tap hole, with the size from the thread mill (pitch and major diameter), as in Estlcam's tool
 * list. A thread mill cuts nothing else.
 */
function threadAt(
  region: ArtworkRegion,
  mode: RegionMode,
  depthMm: number,
  base: number,
  options: ArtworkCutOptions,
  paths: ArtworkPath[],
  diagnostics: ArtworkDiagnostic[],
): void {
  const { tool } = options;
  const name = `Shape ${region.index + 1}`;
  const fail = (code: string, message: string) =>
    diagnostics.push({ severity: 'error', code, message, region: region.index });
  if (tool.type !== 'thread-mill') {
    fail(
      'THREAD_NEEDS_THREAD_MILL',
      `${name}: a thread needs a thread mill (tool list: type thread mill with pitch and thread diameter)`,
    );
    return;
  }
  if (mode !== 'thread') {
    fail(
      'THREAD_MILL_ONLY_THREADS',
      `${name}: a thread mill cuts threads only; give the shape another tool`,
    );
    return;
  }
  const pitch = tool.pitchMm ?? 0;
  const major = tool.threadDiameterMm ?? 0;
  const kind = regionSetting(options.regionThread, region) ?? 'inside-right';
  const outside = kind.startsWith('outside');
  const left = kind.endsWith('left');
  const centre: Pt = [(region.minX + region.maxX) / 2, (region.minY + region.maxY) / 2];
  const size = Math.min(region.maxX - region.minX, region.maxY - region.minY);
  if (outside) {
    // Outside the tool cuts down to the core of the stud: ISO metric d3 = d − 1.22687 P.
    const core = major - 1.22687 * pitch;
    const radiusMm = core / 2 + tool.diameterMm / 2;
    if (!(pitch > 0) || !(core > 0)) {
      fail('THREAD_TOOL_INVALID', `${name}: the thread mill needs a pitch and a thread diameter`);
      return;
    }
    if (size < core) {
      diagnostics.push({
        severity: 'warning',
        code: 'THREAD_STUD_TOO_THIN',
        message: `${name} is ${fmt(size)} mm wide, thinner than the ${fmt(core)} mm core of the thread: the thread mill cuts no thread there`,
        region: region.index,
      });
    }
    paths.push({
      points: [[centre[0] + radiusMm + tool.diameterMm, centre[1]], centre],
      closed: false,
      depthMm,
      stage: base,
      singlePass: true,
      thread: { radiusMm, pitchMm: pitch, outside: true, ...(left ? { left: true } : {}) },
    });
    return;
  }
  const radiusMm = (major - tool.diameterMm) / 2;
  if (!(pitch > 0) || !(radiusMm > 0)) {
    fail(
      'THREAD_TOOL_INVALID',
      `${name}: the thread mill needs a pitch and a thread diameter above its own diameter`,
    );
    return;
  }
  const hole = size;
  if (hole < tool.diameterMm) {
    fail(
      'THREAD_HOLE_TOO_SMALL',
      `${name} is ${fmt(hole)} mm wide: the ${fmt(tool.diameterMm)} mm thread mill does not fit. Draw or drill the tap hole first`,
    );
    return;
  }
  if (hole >= major) {
    diagnostics.push({
      severity: 'warning',
      code: 'THREAD_HOLE_TOO_BIG',
      message: `${name} is ${fmt(hole)} mm wide, as wide as the ${fmt(major)} mm thread or wider: the thread mill cuts no thread there`,
      region: region.index,
    });
  }
  paths.push({
    points: [centre],
    closed: false,
    depthMm,
    stage: base,
    singlePass: true,
    thread: { radiusMm, pitchMm: pitch, ...(left ? { left: true } : {}) },
  });
}

/**
 * Without a hand-set order, parts and cut-outs are cut along the shortest way (B-35): shapes
 * inside other shapes first, as before, and within each nesting level always the nearest next
 * shape from where the tool stands. A closed contour starts at its point nearest to the tool, and
 * the tool ends there again.
 */
function shortestPartOrder(geometry: ArtworkGeometry, options: ArtworkCutOptions): number[] {
  const through = geometry.regions.filter((r) =>
    THROUGH_MODES.includes(options.modes[r.index] ?? options.defaultMode),
  );
  const levels = [...new Set(through.map((r) => r.insideDepth ?? 0))].sort((a, b) => b - a);
  const order: number[] = [];
  let cursor: Pt = [0, 0];
  const nearest = (r: ArtworkRegion): { d: number; at: Pt } => {
    let best = { d: Infinity, at: cursor };
    for (const p of r.loops[0] ?? []) {
      const d = Math.hypot(p[0] - cursor[0], p[1] - cursor[1]);
      if (d < best.d) best = { d, at: p };
    }
    return best;
  };
  for (const level of levels) {
    const left = through.filter((r) => (r.insideDepth ?? 0) === level);
    while (left.length) {
      let pick = 0;
      let best = nearest(left[0]!);
      for (let i = 1; i < left.length; i++) {
        const n = nearest(left[i]!);
        if (n.d < best.d) [pick, best] = [i, n];
      }
      order.push(left.splice(pick, 1)[0]!.index);
      cursor = best.at;
    }
  }
  return order;
}

/**
 * Paths inside a pocket cut before them start at the pocket floor instead of the stock top: the
 * material above is gone, so passes there would cut air (B-35). A path counts as inside when every
 * tool centre point keeps a tool radius from the pocket's loops, its holes and its islands, so the
 * tool only meets the cleared area above the floor. Only pockets cut earlier count: through cuts
 * come after all pockets, other shapes after the pockets with a lower index.
 */
function skipClearedDepth(
  paths: ArtworkPath[],
  owner: Map<ArtworkPath, { region: ArtworkRegion; mode: RegionMode }>,
  islands: ArtworkRegion[],
  r: number,
): void {
  const pockets = new Map<number, { region: ArtworkRegion; floor: number; loops: Pt[][] }>();
  for (const p of paths) {
    const o = owner.get(p);
    if (!o || o.mode !== 'pocket' || p.through) continue;
    const known = pockets.get(o.region.index);
    const outer = o.region.loops[0];
    const loops = o.region.loops.concat(
      islands
        .filter((i) => outer && i.loops[0] && pointInPolygon(i.loops[0][0]!, outer))
        .flatMap((i) => i.loops),
    );
    pockets.set(o.region.index, {
      region: o.region,
      floor: Math.max(known?.floor ?? 0, p.depthMm),
      loops,
    });
  }
  if (!pockets.size) return;
  const inside = (pt: Pt, loops: Pt[][]) => {
    if (loops.filter((loop) => pointInPolygon(pt, loop)).length % 2 !== 1) return false;
    return loops.every((loop) =>
      loop.every((a, i) => i === 0 || segmentDistance(pt, loop[i - 1]!, a) >= r - 1e-6),
    );
  };
  const drop = new Set<ArtworkPath>();
  for (const p of paths) {
    const o = owner.get(p);
    if (!o) continue;
    const later = (pocket: ArtworkRegion) =>
      THROUGH_MODES.includes(o.mode) || o.region.index > pocket.index;
    let cleared = 0;
    for (const pocket of pockets.values()) {
      if (pocket.region.index === o.region.index || pocket.floor <= cleared) continue;
      if (!later(pocket.region)) continue;
      if (p.points.every((pt) => inside(pt, pocket.loops))) cleared = pocket.floor;
    }
    if (cleared === 0 || cleared <= (p.startDepthMm ?? 0) + 1e-9) continue;
    if (p.depthMm <= cleared + 1e-9) {
      drop.add(p);
      continue;
    }
    p.startDepthMm = cleared;
    if (p.rampFromMm !== undefined && p.rampFromMm < cleared) p.rampFromMm = cleared;
  }
  if (drop.size) {
    const kept = paths.filter((p) => !drop.has(p));
    paths.length = 0;
    paths.push(...kept);
  }
}

/**
 * Tab intervals along a held contour (arc length from its start, mm): where the operator put
 * them (any number, the count does not apply), else `count` evenly spaced. The raised stretch is
 * the bridge plus the tool width (the tool eats a radius at each end, Estlcam
 * `Anbindungsliste`). A tab may lie across the start of the contour: its interval then starts
 * inside the contour and ends past its length. Tabs that overlap an earlier one are dropped.
 */
function tabIntervals(
  loop: Pt[],
  tabs: TabSettings,
  tool: ArtworkTool,
  chosen: readonly Pt[] | undefined,
): [number, number][] {
  const length = pathLength(loop);
  const span = tabs.widthMm + tool.diameterMm;
  if (length < span) return [];
  const count = Math.min(tabs.count, Math.floor((0.6 * length) / span));
  const centres = chosen?.length
    ? chosen.map((p) => arcPositionOf(loop, p))
    : Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * length);
  const intervals: [number, number][] = [];
  for (const c of centres
    .map((c) => (((c - span / 2) % length) + length) % length)
    .sort((a, b) => a - b)) {
    const last = intervals[intervals.length - 1];
    if (last && c < last[1] + 1e-6) continue;
    intervals.push([c, c + span]);
  }
  // The last tab may run past the start into the first one.
  const first = intervals[0];
  const last = intervals[intervals.length - 1];
  if (intervals.length > 1 && last![1] - length > first![0] - 1e-6) intervals.pop();
  return tabs.inverted ? invertedTabs(intervals, length) : intervals;
}

/**
 * The stretches between the tabs, as tabs (Estlcam: invert tabs). The tool then cuts over each
 * former tab span, which is tab length plus tool diameter, and lifts everywhere else.
 */
export function invertedTabs(intervals: [number, number][], length: number): [number, number][] {
  if (!intervals.length) return [];
  const out: [number, number][] = [];
  intervals.forEach(([, b], i) => {
    const next = i + 1 < intervals.length ? intervals[i + 1]![0] : intervals[0]![0] + length;
    if (next - b > 1e-6) out.push([b % length, (b % length) + (next - b)]);
  });
  return out.sort((x, y) => x[0] - y[0]);
}

/** A tab: its centre on the tool path and the shape it holds (drawing coordinates, mm). */
export interface TabMark {
  region: number;
  x: number;
  y: number;
  /**
   * The material the tab keeps, along the tool path: the tool rises over tab length plus tool
   * diameter, and the tool radius at each end still cuts, so this stretch is the tab length.
   * Drawn with the tool width, it shows the bridge in the groove.
   */
  path: Pt[];
}

/** The first `length` millimetres of a polyline. */
function polylinePrefix(points: Pt[], length: number): Pt[] {
  const out: Pt[] = [points[0]!];
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (walked + d >= length) {
      const t = d > 0 ? (length - walked) / d : 0;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      return out;
    }
    out.push(b);
    walked += d;
  }
  return out;
}

/**
 * Where the tabs of parts and cut-outs sit, without generating the toolpaths: the centre of each
 * bridge on the held contour (the outside of a part, the inside of a cut-out). Same positions
 * as the toolpath uses.
 */
export function artworkTabMarks(
  geometry: ArtworkGeometry,
  options: Pick<
    ArtworkCutOptions,
    'tool' | 'modes' | 'defaultMode' | 'tabs' | 'regionTabs' | 'tabPoints' | 'startPoints'
  >,
): TabMark[] {
  if (options.tool.type === 'v-bit') return [];
  const r = options.tool.diameterMm / 2;
  const marks: TabMark[] = [];
  for (const region of geometry.regions) {
    const mode = options.modes[region.index] ?? options.defaultMode;
    if (mode !== 'part' && mode !== 'part-open' && mode !== 'cutout') continue;
    // Each object may have its own tab count and size.
    const tabs = tabsFor(region, options);
    if (!tabs || !(tabs.count > 0 || options.tabPoints?.[region.index]?.length)) continue;
    const outer = region.loops[0];
    if (!outer) continue;
    for (const raw of offsetLoop(outer, mode === 'cutout' ? -r : r)) {
      const loop = startLoopAt(raw, options.startPoints?.[region.index]?.[0]);
      for (const [a, b] of tabIntervals(
        loop,
        tabs,
        options.tool,
        options.tabPoints?.[region.index],
      )) {
        const length = pathLength(loop);
        const [x, y] = pointAtLength(loop, ((a + b) / 2) % length);
        const path = polylinePrefix(loopFrom(loop, a + r), Math.max(0.1, b - a - 2 * r));
        marks.push({ region: region.index, x, y, path });
      }
    }
  }
  return marks;
}

/** Estlcam "Automatic → Create tabs": target distance and the allowed number per contour. */
export interface AutoTabSettings {
  distanceMm: number;
  minCount: number;
  maxCount: number;
}

/**
 * Tab points as Estlcam's automatic tabs place them (`Autoanbindung`): per held contour the
 * spacing is the target distance, at least five tool diameters; the count is the contour length
 * over that spacing, clamped to the limits and rounded; tab i sits at (i + 0.5) / count of the
 * length from the contour start. Only parts and cut-outs among `shapes` get tabs.
 */
export function autoTabPoints(
  geometry: ArtworkGeometry,
  options: Pick<ArtworkCutOptions, 'tool' | 'modes' | 'defaultMode' | 'startPoints'>,
  shapes: readonly number[],
  settings: AutoTabSettings,
): Record<number, Pt[]> {
  const out: Record<number, Pt[]> = {};
  if (options.tool.type === 'v-bit') return out;
  const r = options.tool.diameterMm / 2;
  const spacing = Math.max(settings.distanceMm, 5 * options.tool.diameterMm);
  for (const region of geometry.regions) {
    if (!shapes.includes(region.index)) continue;
    const mode = options.modes[region.index] ?? options.defaultMode;
    if (!THROUGH_MODES.includes(mode)) continue;
    const outer = region.loops[0];
    if (!outer) continue;
    const points: Pt[] = [];
    for (const raw of offsetLoop(outer, mode === 'cutout' ? -r : r)) {
      const loop = startLoopAt(raw, options.startPoints?.[region.index]?.[0]);
      const length = pathLength(loop);
      const count = Math.round(
        Math.min(Math.max(length / spacing, settings.minCount), settings.maxCount),
      );
      for (let i = 0; i < count; i++) {
        const [x, y] = pointAtLength(loop, ((i + 0.5) / count) * length);
        points.push([Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
      }
    }
    out[region.index] = points;
  }
  return out;
}

/** The innermost ring (`l` 0) of each depth enters on a ramp, from the depth cleared before. */
const entry = (
  l: number,
  above: number | undefined,
): Pick<ArtworkPath, 'entryRamp' | 'rampFromMm'> =>
  l === 0 ? { entryRamp: true, ...(above !== undefined ? { rampFromMm: above } : {}) } : {};

/**
 * Estlcam "Kreistasche": the outline of the shape milled out completely, ring by ring from the
 * centre outwards. Each depth enters on the innermost ring (a helix with a plunge angle set); the
 * rings of one depth are joined without lifting. A hole as big as the tool is drilled; a smaller
 * one is an error, as in Estlcam. A depth at or below the stock thickness goes through.
 */
function circlePocket(
  region: ArtworkRegion,
  depthMm: number,
  /** Start depth of the shape: its paths are lowered by it afterwards. */
  startDepthMm: number,
  stage: number,
  options: ArtworkCutOptions,
  paths: ArtworkPath[],
  diagnostics: ArtworkDiagnostic[],
): void {
  const { tool } = options;
  const name = `Shape ${region.index + 1}`;
  if (tool.type === 'v-bit') {
    diagnostics.push({
      severity: 'error',
      code: 'CIRCLE_POCKET_NEEDS_END_MILL',
      message: `${name}: a circular pocket needs a flat end mill, not a V-bit`,
      region: region.index,
    });
    return;
  }
  const thickness = options.stockThicknessMm;
  let depth = depthMm;
  let through = false;
  if (thickness !== undefined && startDepthMm + depthMm >= thickness - 1e-9) {
    const limit = options.throughDepthMm;
    if (limit === null || limit === undefined) {
      diagnostics.push({
        severity: 'error',
        code: 'CUTOUT_NEEDS_SPOILBOARD',
        message: `${name}: a circular pocket down to ${fmt(startDepthMm + depthMm)} mm goes through the ${fmt(thickness)} mm stock and needs a spoilboard under the workpiece (Workpiece & tools → Spoilboard)`,
        region: region.index,
      });
      return;
    }
    depth = Math.min(depthMm, limit - startDepthMm);
    through = true;
  }
  const r = tool.diameterMm / 2;
  const outer = region.loops[0];
  if (!outer) return;
  const step = Math.max(0.05, (tool.diameterMm * options.stepoverPercent) / 100);
  // Finishing allowance (Estlcam Schlichten): the rings stay that far from the edge and one pass
  // at full depth cuts it to size. A negative one has already made the shape bigger (`oversized`).
  const allowance = finishFor(region, options);
  const finish = allowance > 0 ? offsetLoop(outer, -r) : [];
  const first = finish.length ? r + allowance : r;
  const rings: Pt[][][] = [];
  for (let d = first; rings.length < 10_000; d += step) {
    const loops = offsetLoop(outer, -d);
    if (!loops.length) break;
    rings.push(loops);
  }
  if (!rings.length && finish.length) rings.push(finish.splice(0));
  if (!rings.length) {
    const circle = asCircle(outer);
    if (circle && circle.r >= r * 0.98 && circle.r <= r * 1.1) {
      paths.push({
        points: [[circle.cx, circle.cy]],
        closed: false,
        depthMm: depth,
        stage,
        singlePass: false,
        drill: true,
        ...(through ? { through: true } : {}),
      });
      return;
    }
    diagnostics.push({
      severity: 'error',
      code: 'HOLE_TOO_SMALL',
      message: `${name} is smaller than the ${fmt(tool.diameterMm)} mm tool: choose a thinner tool for this circular pocket`,
      region: region.index,
    });
    return;
  }
  const area = { id: region.index * 1000 + 999, loops: rings[0]! };
  depthLevels(options.depthPerPassMm, depth).forEach((level, p, all) => {
    rings
      .slice()
      .reverse()
      .forEach((loops, l) => {
        for (const loop of loops) {
          paths.push({
            points: loop,
            closed: true,
            depthMm: level,
            stage: stage + p * 1e3 + l,
            singlePass: true,
            clearArea: area,
            region: region.index,
            ...(through ? { through: true } : {}),
            ...entry(l, all[p - 1]),
          });
        }
      });
  });
  for (const loop of finish) {
    paths.push({
      points: loop,
      closed: true,
      depthMm: depth,
      stage: stage + 999_000,
      singlePass: true,
      cutSide: 'inside',
      finish: true,
      region: region.index,
      ...(through ? { through: true } : {}),
    });
  }
}

/**
 * Cutting order as in Estlcam: all engraving first, then the holes of every part, then the
 * contours that release a piece (part outsides, cut-outs), inner ones first.
 */
const PART_STAGE = 1e12;
const RELEASE_STAGE = 1e14;

/** Parts, their holes and cut-outs: through the stock, holes before the outer contour, tabs. */
function cutOut(
  region: ArtworkRegion,
  mode: RegionMode,
  options: ArtworkCutOptions,
  paths: ArtworkPath[],
  diagnostics: ArtworkDiagnostic[],
): void {
  const { tool } = options;
  const name = `Shape ${region.index + 1}`;
  if (tool.type === 'v-bit') {
    diagnostics.push({
      severity: 'error',
      code: 'CUTOUT_NEEDS_END_MILL',
      message: `${name}: cutting out needs a flat end mill, not a V-bit`,
      region: region.index,
    });
    return;
  }
  const through = options.throughDepthMm;
  if (through === null || through === undefined) {
    diagnostics.push({
      severity: 'error',
      code: 'CUTOUT_NEEDS_SPOILBOARD',
      message: `${name}: cutting through the stock needs a spoilboard under the workpiece (Workpiece & tools → Spoilboard)`,
      region: region.index,
    });
    return;
  }
  const r = tool.diameterMm / 2;
  const listed = options.partOrder?.indexOf(region.index) ?? -1;
  // Without a hand-set order, shapes inside other shapes come first (innermost first).
  const inner = 99 - Math.min(region.insideDepth ?? 0, 99);
  const rank =
    listed >= 0 ? listed : (options.partOrder?.length ?? 0) + inner * 2000 + region.index;
  const stage = PART_STAGE + (rank + 1) * 1e7;
  const releaseStage = RELEASE_STAGE + (rank + 1) * 1e7;
  const thickness = options.stockThicknessMm ?? through;
  const tabs = tabsFor(region, options) ?? { count: 0, widthMm: 0, heightMm: 0 };
  // Estlcam measures the tab height from the final depth of the cut (`Z_Anbindung`). A tab as
  // high as the cut or higher is Estlcam's "Full": the tool rises to the stock top over it.
  const tabTop = Math.max(0, through - tabs.heightMm);
  /** Placed tabs count even when the part's tab count is 0. */
  const held = tabs.count > 0 || Boolean(options.tabPoints?.[region.index]?.length);
  if (held && tabs.heightMm <= 0) {
    diagnostics.push({
      severity: 'error',
      code: 'TAB_HEIGHT_INVALID',
      message: `Tab height ${fmt(tabs.heightMm)} mm must be above 0 (stock ${fmt(thickness)} mm, cut depth ${fmt(through)} mm)`,
      region: region.index,
    });
    return;
  }
  const withTabs = (loop: Pt[]): Pick<ArtworkPath, 'tabs' | 'tabTopDepthMm' | 'tabRound'> => {
    const intervals = tabIntervals(loop, tabs, tool, options.tabPoints?.[region.index]);
    if (!intervals.length) return {};
    return { tabs: intervals, tabTopDepthMm: tabTop, ...(tabs.round ? { tabRound: true } : {}) };
  };
  const start = options.startPoints?.[region.index]?.[0];
  const contour = (
    raw: Pt[],
    order: number,
    holds: boolean,
    cutSide: 'outside' | 'inside',
    releases = holds,
    finishing = false,
  ) => {
    const loop = overcutLoop(startLoopAt(raw, start), options.cornerOvercuts?.[region.index], r);
    paths.push({
      cutSide,
      points: loop,
      closed: true,
      depthMm: through,
      stage: (releases ? releaseStage : stage) + order + (finishing ? 1 : 0),
      singlePass: finishing,
      through: true,
      region: region.index,
      ...(finishing ? { finish: true } : {}),
      ...(start ? { fixedStart: true } : {}),
      ...(holds ? withTabs(loop) : {}),
    });
  };

  const [outer, ...holes] = region.loops;
  if (!outer) return;
  const allowance = finishFor(region, options);
  /**
   * The contours of the tool path around `loop` (outside: `sign` 1, inside: −1): with a
   * finishing allowance first the roughing contour, then the finishing contour at size.
   */
  const walls = (loop: Pt[], sign: 1 | -1): { rough: Pt[][]; finish: Pt[][] } => {
    const exact = offsetLoop(loop, sign * r);
    if (allowance <= 0 || !exact.length) return { rough: exact, finish: [] };
    const rough = offsetLoop(loop, sign * (r + allowance));
    return rough.length ? { rough, finish: exact } : { rough: exact, finish: [] };
  };

  if (mode === 'cutout') {
    const { rough: inside, finish } = walls(outer, -1);
    if (!inside.length) {
      diagnostics.push({
        severity: 'warning',
        code: 'CUTOUT_TOO_SMALL',
        message: `${name} is smaller than the ${fmt(tool.diameterMm)} mm tool and is not cut out`,
        region: region.index,
      });
      return;
    }
    inside.forEach((loop) => contour(loop, 1, true, 'inside'));
    finish.forEach((loop) => contour(loop, 1, true, 'inside', true, true));
    if (!held) {
      diagnostics.push({
        severity: 'warning',
        code: 'LOOSE_PIECE',
        message: `${name}: the cut-out piece comes loose (no tabs) and may be thrown by the tool`,
        region: region.index,
      });
    }
    return;
  }

  // Holes first.
  holes.forEach((hole, h) => {
    const order = 1 + h * 1e5;
    if (mode === 'part-open') {
      const { rough: inside, finish } = walls(hole, -1);
      if (inside.length) {
        inside.forEach((loop) => contour(loop, order, false, 'inside'));
        finish.forEach((loop) => contour(loop, order, false, 'inside', false, true));
        diagnostics.push({
          severity: 'warning',
          code: 'LOOSE_PIECE',
          message: `${name}, hole ${h + 1}: only its edge is cut, the waste inside comes loose. Use "Part" to mill holes out completely.`,
          region: region.index,
        });
        return;
      }
    } else {
      // Mill the hole out completely, from the centre outwards, pass by pass.
      const step = Math.max(0.05, (tool.diameterMm * options.stepoverPercent) / 100);
      const levels: Pt[][][] = [];
      const finish = allowance > 0 ? offsetLoop(hole, -r) : [];
      const first = finish.length && offsetLoop(hole, -(r + allowance)).length ? r + allowance : r;
      for (let d = first; levels.length < 10_000; d += step) {
        const loops = offsetLoop(hole, -d);
        if (!loops.length) break;
        levels.push(loops);
      }
      if (levels.length) {
        // The outermost ring is the edge of the area the tool centre may roam: inside it the tool
        // only removes waste of this hole.
        const area = { id: region.index * 1000 + h, loops: levels[0]! };
        depthLevels(options.depthPerPassMm, through).forEach((depth, p, all) => {
          levels
            .slice()
            .reverse()
            .forEach((loops, l) => {
              for (const loop of loops) {
                paths.push({
                  points: loop,
                  closed: true,
                  depthMm: depth,
                  stage: stage + order + p * 1e3 + l,
                  singlePass: true,
                  through: true,
                  clearArea: area,
                  ...entry(l, all[p - 1]),
                });
              }
            });
        });
        if (first > r) {
          for (const loop of finish) {
            paths.push({
              points: startLoopAt(loop, start),
              closed: true,
              depthMm: through,
              stage: stage + order + 99_000,
              singlePass: true,
              through: true,
              cutSide: 'inside',
              finish: true,
              ...(start ? { fixedStart: true } : {}),
            });
          }
        }
        return;
      }
    }
    // The tool does not fit: drill a hole that is as big as the tool, otherwise report it.
    const circle = asCircle(hole);
    if (circle && circle.r >= r * 0.98 && circle.r <= r * 1.1) {
      paths.push({
        points: [[circle.cx, circle.cy]],
        closed: false,
        depthMm: through,
        stage: stage + order,
        singlePass: false,
        through: true,
      });
      return;
    }
    diagnostics.push({
      severity: 'warning',
      code: 'HOLE_TOO_SMALL',
      message: `${name}, hole ${h + 1} is smaller than the ${fmt(tool.diameterMm)} mm tool and is not cut`,
      region: region.index,
    });
  });

  // Then the outside, with the tool outside the edge.
  const { rough: outside, finish: outsideFinish } = walls(outer, 1);
  outside.forEach((loop) => contour(loop, 5e6, true, 'outside'));
  outsideFinish.forEach((loop) => contour(loop, 5e6, true, 'outside', true, true));
  if (!held) {
    diagnostics.push({
      severity: 'warning',
      code: 'LOOSE_PIECE',
      message: `${name}: the part comes loose at the end (no tabs) and may be thrown by the tool`,
      region: region.index,
    });
  }
}

// ---- analysis ----------------------------------------------------------------------------------

export interface RegionAnalysis {
  index: number;
  label: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  areaMm2: number;
  holes: number;
  /** Typical stroke width of the shape. */
  strokeWidthMm: number;
  /** Widest spot (largest inscribed circle diameter). */
  maxWidthMm: number;
  /** Narrowest gap to another shape or inside one of its holes; null if none nearby. */
  minGapMm: number | null;
  /** Share of the area a pocket with the current flat tool cannot reach (0 for V-bits). */
  pocketLoss: number;
  /** V-bit depth at which the whole shape is V-carved without a flat bottom. */
  vcarveFullDepthMm: number | null;
  suggestedMode: RegionMode;
  notes: string[];
}

export interface ArtworkAnalysis {
  widthMm: number;
  heightMm: number;
  tool: ArtworkTool;
  depthMm: number;
  regions: RegionAnalysis[];
  /** Overall advice (tool choice, depth). */
  recommendations: string[];
  /** Suggested depth: V-bit max depth so most shapes are fully V-carved; else unchanged. */
  suggestedDepthMm: number;
}

type RegionMeasure = {
  field: ReturnType<typeof regionField>;
  holeWidths: number[];
  /** Pocket loss by tool radius. */
  loss: Map<number, number>;
};

/** Gaps between the shapes, by region list (a mode change keeps the list). */
const GAPS = new WeakMap<ArtworkRegion[], ReturnType<typeof regionGaps>>();

/**
 * Distance fields by outline. They depend on the loops only, not on tool, depth or modes, and
 * take most of the analysis time; copies share their original's loops and so its entry.
 */
const MEASURES = new WeakMap<ArtworkRegion['loops'], RegionMeasure>();

function measureRegion(region: ArtworkRegion): RegionMeasure {
  const known = MEASURES.get(region.loops);
  if (known) return known;
  const cell = cellSize(region, 0.05);
  const measure = {
    field: regionField(region.loops, cell),
    holeWidths: region.loops.slice(1).map((hole) => 2 * regionField([hole], cell).maxD),
    loss: new Map<number, number>(),
  };
  MEASURES.set(region.loops, measure);
  return measure;
}

function lossFor(measure: RegionMeasure, r: number): number {
  let loss = measure.loss.get(r);
  if (loss === undefined) {
    loss = pocketLoss(measure.field, r);
    measure.loss.set(r, loss);
  }
  return loss;
}

export function analyzeArtwork(
  geometry: ArtworkGeometry,
  tool: ArtworkTool,
  depthMm: number,
  modes: readonly RegionMode[] = [],
  defaultMode: RegionMode = 'outline',
): ArtworkAnalysis {
  const vbit = tool.type === 'v-bit' && Boolean(tool.angleDeg);
  const groove = grooveWidth(tool, depthMm);
  const measured = geometry.regions.map(measureRegion);
  const fields = measured.map((m) => m.field);
  const holeWidths = measured.map((m) => m.holeWidths);
  let gaps = GAPS.get(geometry.regions);
  if (!gaps) {
    gaps = regionGaps(geometry.regions);
    GAPS.set(geometry.regions, gaps);
  }
  const xMid = (geometry.widthMm || 1) / 3;

  const regions = geometry.regions.map((region, i): RegionAnalysis => {
    const field = fields[i]!;
    const stroke = strokeWidth(field);
    const maxWidth = 2 * field.maxD;
    const minGap = [gaps[i], ...holeWidths[i]!].reduce<number | null>(
      (min, g) => (g === null || g === undefined ? min : min === null ? g : Math.min(min, g)),
      null,
    );
    const loss = vbit ? 0 : lossFor(measured[i]!, tool.diameterMm / 2);
    const fullDepth = vbit ? vDepthForWidth(tool, maxWidth) : null;
    const mode = modes[i] ?? defaultMode;
    const notes: string[] = [];
    if (mode === 'outline') {
      if (groove >= stroke * 0.9) {
        notes.push(
          `Outline: the ${fmt(groove)} mm groove fills this ${fmt(stroke)} mm wide shape and makes it ~${fmt(groove / 2)} mm wider on each side.`,
        );
      }
      if (minGap !== null && groove > minGap) {
        notes.push(`Outline: the ${fmt(minGap)} mm gap is cut away (groove ${fmt(groove)} mm).`);
      }
    }
    if (mode === 'pocket' && !vbit) {
      if (loss >= 0.999)
        notes.push(`Pocket: narrower than the ${fmt(tool.diameterMm)} mm tool, nothing is cut.`);
      else if (loss > 0.1)
        notes.push(`Pocket: ${Math.round(loss * 100)} % stays uncut (narrower than the tool).`);
    }
    const cone = vbit ? vDepthForWidth(tool, tool.diameterMm) : Infinity;
    if (
      (mode === 'vcarve' || (mode === 'pocket' && vbit)) &&
      fullDepth !== null &&
      fullDepth > cone + 1e-6
    ) {
      notes.push(
        `V-carve: wider than the ${fmt(tool.diameterMm)} mm bit; it cuts at most ${fmt(cone)} mm deep and clears the floor there.`,
      );
    } else if (
      (mode === 'vcarve' || (mode === 'pocket' && vbit)) &&
      fullDepth !== null &&
      fullDepth > depthMm + 1e-6
    ) {
      notes.push(
        `V-carve: fully V-shaped at ${fmt(fullDepth)} mm; at ${fmt(depthMm)} mm it gets a flat bottom.`,
      );
    }
    if (mode === 'vcarve' && !vbit) notes.push('V-carve needs a V-bit.');
    const suggestedMode: RegionMode = vbit ? 'vcarve' : loss <= 0.1 ? 'pocket' : 'outline';
    const cx = (region.minX + region.maxX) / 2;
    const where = cx < xMid ? 'left' : cx > 2 * xMid ? 'right' : 'centre';
    return {
      index: region.index,
      label: `Shape ${i + 1} · ${where} · ${fmt(region.maxX - region.minX)} × ${fmt(region.maxY - region.minY)} mm`,
      minX: region.minX,
      minY: region.minY,
      maxX: region.maxX,
      maxY: region.maxY,
      areaMm2: region.areaMm2,
      holes: region.loops.length - 1,
      strokeWidthMm: stroke,
      maxWidthMm: maxWidth,
      minGapMm: minGap,
      pocketLoss: loss,
      vcarveFullDepthMm: fullDepth,
      suggestedMode,
      notes,
    };
  });

  const recommendations: string[] = [];
  const strokes = regions.map((r) => r.strokeWidthMm).sort((a, b) => a - b);
  const thinnest = strokes[0] ?? 0;
  const gapsAll = regions.map((r) => r.minGapMm).filter((g): g is number => g !== null);
  const narrowestGap = gapsAll.length ? Math.min(...gapsAll) : null;
  let suggestedDepthMm = depthMm;
  if (vbit) {
    // Depth that V-carves ~75 % of the shapes completely; at least 0.3 mm.
    const full = regions.map((r) => r.vcarveFullDepthMm ?? 0).sort((a, b) => a - b);
    const p75 = full[Math.min(full.length - 1, Math.floor(full.length * 0.75))] ?? depthMm;
    // Never deeper than the cone of the bit cuts.
    const cone = vDepthForWidth(tool, tool.diameterMm);
    suggestedDepthMm = Math.max(
      0.3,
      Math.min(Math.floor(cone * 10) / 10, Math.ceil(p75 * 10) / 10),
    );
    recommendations.push(
      `V-bit ${fmt(tool.angleDeg ?? 0)}°: max depth ${fmt(suggestedDepthMm)} mm V-carves shapes up to ${fmt(grooveWidth(tool, suggestedDepthMm))} mm wide completely; wider shapes get a flat bottom.`,
    );
  } else {
    const lossy = regions.filter((r) => r.pocketLoss > 0.1).length;
    if (lossy) {
      const fit = Math.floor(thinnest * 0.8 * 10) / 10;
      recommendations.push(
        `${lossy} of ${regions.length} shapes are too narrow to pocket with the ${fmt(tool.diameterMm)} mm tool (thinnest stroke ${fmt(thinnest)} mm). Pockets everywhere need a flat end mill ≤ ${fmt(Math.max(0.1, fit))} mm.`,
      );
    }
    if (groove >= thinnest * 0.9 || (narrowestGap !== null && groove > narrowestGap)) {
      recommendations.push(
        `Outlines with the ${fmt(groove)} mm tool make thin strokes bolder${narrowestGap !== null && groove > narrowestGap ? ` and cut away gaps down to ${fmt(narrowestGap)} mm` : ''}.`,
      );
    }
    const depth60 = vDepthForWidth(
      { ...tool, type: 'v-bit', angleDeg: 60, tipDiameterMm: 0.2 },
      thinnest,
    );
    const depth90 = vDepthForWidth(
      { ...tool, type: 'v-bit', angleDeg: 90, tipDiameterMm: 0.2 },
      thinnest,
    );
    if (lossy || groove >= thinnest * 0.9) {
      recommendations.push(
        `Best for this artwork: a V-bit (V-carve). Thin strokes (${fmt(thinnest)} mm) need ~${fmt(depth60)} mm at 60° or ~${fmt(depth90)} mm at 90°.`,
      );
    }
  }
  return {
    widthMm: geometry.widthMm,
    heightMm: geometry.heightMm,
    tool,
    depthMm,
    regions,
    recommendations,
    suggestedDepthMm,
  };
}

/** Smallest distance from each region to any other region (null if none within 20 mm). */
function regionGaps(regions: ArtworkRegion[]): (number | null)[] {
  return regions.map((a, i) => {
    let best: number | null = null;
    regions.forEach((b, j) => {
      if (i === j) return;
      const bx = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
      const by = Math.max(0, b.minY - a.maxY, a.minY - b.maxY);
      if (Math.hypot(bx, by) > 20 || (best !== null && Math.hypot(bx, by) >= best)) return;
      const d = polygonDistance(a.loops[0]!, b.loops[0]!);
      if (best === null || d < best) best = d;
    });
    return best;
  });
}

function polygonDistance(a: Pt[], b: Pt[]): number {
  let best = Infinity;
  const check = (pts: Pt[], segs: Pt[]) => {
    for (const p of pts) {
      for (let k = 0; k + 1 < segs.length; k++) {
        best = Math.min(best, segmentDistance(p, segs[k]!, segs[k + 1]!));
      }
    }
  };
  check(a, b);
  check(b, a);
  return best;
}

// ---- helpers -----------------------------------------------------------------------------------

function close(loop: Pt[]): Pt[] {
  const first = loop[0]!;
  const last = loop[loop.length - 1]!;
  return first[0] === last[0] && first[1] === last[1] ? loop : [...loop, first];
}

function bbox(loop: Pt[]) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of loop) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

export function pointInPolygon([x, y]: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t =
    len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function fmt(v: number): string {
  return String(Math.round(v * 10) / 10);
}
