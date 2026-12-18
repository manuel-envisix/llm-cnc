import { fitArcs } from './arc-fit.ts';
import {
  layoutText,
  textWidthUnits,
  unsupportedCharacters,
  type FontId,
  type Point2,
} from './stroke-font.ts';
import { arcPositionOf, depthLevels, loopFrom, pathLength, pointAtLength } from './offset.ts';
import {
  MachiningSpecSchema,
  type MachiningSpec,
  type MachiningSpecInput,
  type Operation,
  type Shape,
} from './spec.ts';
import { artworkGeometry, artworkToolpaths, layoutGeometry, pointInPolygon } from './artwork.ts';
import { svgToPolylines } from './svg.ts';

export interface CamDiagnostic {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  operation?: number;
}

/** A 2D path to cut at a given depth (work coordinates, mm). */
export interface CutPath {
  points: Point2[];
  closed: boolean;
  depthMm: number;
  operation: number;
  /** The drawing object the path belongs to (tiles keep each object whole). */
  object?: string;
  /** Cutting order within the job (lower first); paths of one stage are ordered by distance. */
  stage?: number;
  /** Machining order class of its object (Estlcam "Nr."): lower first, before `stage`; 0 = auto. */
  rank?: number;
  /** Cut directly at `depthMm` without stepping down (the path is already incremental). */
  singlePass?: boolean;
  /** Cuts through the stock into the spoilboard (parts, cut-outs). */
  through?: boolean;
  /** Tab intervals (arc length from the path start); passes below `tabTopDepthMm` lift over them. */
  tabs?: [number, number][];
  tabTopDepthMm?: number;
  /** Rounded tabs: the tool rises and falls along a cosine over each tab. */
  tabRound?: boolean;
  /** The start was chosen by the operator: no automatic entry point. */
  fixedStart?: boolean;
  /** Finishing pass: one pass at full depth along the wall at size, after the roughing. */
  finish?: boolean;
  /** First ring of a depth of a pocket or hole: with a ramp set it enters on a spiral. */
  entryRamp?: boolean;
  /** Lead-in point (Estlcam "Anfahrpunkt"): plunge here, then cut straight to the start. */
  leadFrom?: Point2;
  /** Depth already cleared above this ring (the pass before): the ramp starts there. */
  rampFromMm?: number;
  /** Depth where the cut starts (Estlcam "Starttiefe"). */
  startDepthMm?: number;
  /** Where the tool runs relative to the closed loop it follows; used for the cut direction. */
  cutSide?: 'outside' | 'inside';
  /** The path is a full circle; with `cutting.arcs` it is cut as one G2 or G3 arc. */
  circle?: { cx: number; cy: number; r: number };
  /** A drilled hole: one point, pecked, retracting between pecks. */
  drill?: boolean;
  /** An inside thread at the point: down in the tap hole, out to the radius, up in a helix. */
  thread?: { radiusMm: number; pitchMm: number; outside?: boolean; left?: boolean };
  /**
   * Area (work coordinates) in which the tool centre only removes waste of one hole. Paths with
   * the same area id that follow each other are joined at depth without lifting.
   */
  clearArea?: { id: number; loops: Point2[][] };
  /** Depth of one peck (drill paths); the job's depth per pass when omitted. */
  peckMm?: number;
}

export interface CamResult {
  ok: boolean;
  spec: MachiningSpec | null;
  gcode: string[];
  paths: CutPath[];
  diagnostics: CamDiagnostic[];
  summary: {
    passes: number;
    cutLengthMm: number;
    rapidLengthMm: number;
    estimatedSeconds: number;
    bounds: { minX: number; minY: number; maxX: number; maxY: number; minZ: number } | null;
    /** Tab centres on the tool path (work coordinates) and the Z of their top. */
    tabs?: { x: number; y: number; topZ: number }[];
    /**
     * The G-code lines (1-based, inclusive) of each cut path and the drawing object it belongs to
     * (`<operation>:s<shape>` or `<operation>:l<line>`), for views per object.
     */
    pathLines?: { object?: string; operation: number; fromLine: number; toLine: number }[];
  };
}

const fmt = (v: number) => {
  const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};
const dist = (a: Point2, b: Point2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const samePoint = (a: Point2, b: Point2) => dist(a, b) < 1e-6;

function circlePoints(cx: number, cy: number, r: number): Point2[] {
  const n = Math.max(24, Math.ceil((2 * Math.PI * r) / 1));
  const pts: Point2[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function rectPoints(x: number, y: number, w: number, h: number): Point2[] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
    [x, y],
  ];
}

function shapePaths(shape: Shape, offset: number): { points: Point2[]; closed: boolean } | null {
  switch (shape.kind) {
    case 'line':
      return {
        points: [
          [shape.from.xMm, shape.from.yMm],
          [shape.to.xMm, shape.to.yMm],
        ],
        closed: false,
      };
    case 'polyline': {
      const pts = shape.points.map((p) => [p.xMm, p.yMm] as Point2);
      const first = pts[0];
      if (shape.closed && first) pts.push(first);
      return { points: pts, closed: shape.closed };
    }
    case 'rect': {
      const w = shape.widthMm + 2 * offset;
      const h = shape.heightMm + 2 * offset;
      if (w <= 0 || h <= 0) return null;
      return { points: rectPoints(shape.xMm - offset, shape.yMm - offset, w, h), closed: true };
    }
    case 'circle': {
      const r = shape.radiusMm + offset;
      if (r <= 0) return null;
      return { points: circlePoints(shape.cxMm, shape.cyMm, r), closed: true };
    }
  }
}

function autoTextHeight(
  spec: MachiningSpec,
  text: string,
  spacing: number | undefined,
  font: FontId | undefined,
): number {
  const margin = Math.max(10, spec.stock.widthMm * 0.1);
  const maxWidth = spec.stock.widthMm - 2 * margin - spec.tool.diameterMm;
  const maxHeight = spec.stock.depthMm * 0.5;
  const units = Math.max(textWidthUnits(text, spacing, font), 0.5);
  return Math.max(1, Math.floor(Math.min(maxHeight, maxWidth / units) * 2) / 2);
}

function operationPaths(
  spec: MachiningSpec,
  op: Operation,
  index: number,
  diags: CamDiagnostic[],
): CutPath[] {
  const r = spec.tool.diameterMm / 2;
  const center = (
    w: number,
    h: number,
    placement: { anchor: 'center' } | { anchor: 'point'; xMm: number; yMm: number },
  ) =>
    placement.anchor === 'center'
      ? { x: spec.stock.widthMm / 2 - w / 2, y: spec.stock.depthMm / 2 - h / 2 }
      : { x: placement.xMm - w / 2, y: placement.yMm - h / 2 };

  switch (op.type) {
    case 'engrave-text': {
      const bad = unsupportedCharacters(op.text, op.font);
      if (bad.length > 0) {
        diags.push({
          severity: 'error',
          code: 'UNSUPPORTED_CHARACTER',
          message: `Characters not in the engraving font: ${bad.join(' ')}`,
          operation: index,
        });
        return [];
      }
      const spacing = op.letterSpacing;
      const height = op.heightMm ?? autoTextHeight(spec, op.text, spacing, op.font);
      if (op.heightMm === undefined) {
        diags.push({
          severity: 'info',
          code: 'AUTO_TEXT_HEIGHT',
          message: `Text height set to ${fmt(height)} mm to fit the stock`,
          operation: index,
        });
      }
      if (height < spec.tool.diameterMm * 5) {
        diags.push({
          severity: 'warning',
          code: 'TEXT_SMALL_FOR_TOOL',
          message: `Text height ${fmt(height)} mm is small for a ${fmt(spec.tool.diameterMm)} mm tool; letters may merge`,
          operation: index,
        });
      }
      const laid = layoutText(op.text, {
        heightMm: height,
        letterSpacing: spacing,
        font: op.font,
        italic: op.italic,
      });
      const origin = center(laid.widthMm, laid.heightMm, op.placement);
      return laid.strokes.map((s) => ({
        points: s.map(([x, y]) => [x + origin.x, y + origin.y] as Point2),
        closed: s.length > 2 && samePoint(s[0] ?? [0, 0], s[s.length - 1] ?? [1, 1]),
        depthMm: op.depthMm,
        operation: index,
      }));
    }
    case 'contour': {
      const closed = op.shape.kind === 'rect' || op.shape.kind === 'circle';
      if (op.side !== 'on' && !closed) {
        diags.push({
          severity: 'error',
          code: 'OFFSET_NEEDS_CLOSED_SHAPE',
          message: 'Inside/outside contours need a rectangle or circle',
          operation: index,
        });
        return [];
      }
      const offset = op.side === 'inside' ? -r : op.side === 'outside' ? r : 0;
      const path = shapePaths(op.shape, offset);
      if (!path) {
        diags.push({
          severity: 'error',
          code: 'SHAPE_TOO_SMALL',
          message: 'Shape is too small for the tool',
          operation: index,
        });
        return [];
      }
      return [
        {
          ...path,
          depthMm: op.depthMm,
          operation: index,
          ...(op.side === 'on' ? {} : { cutSide: op.side }),
          ...(op.shape.kind === 'circle'
            ? { circle: { cx: op.shape.cxMm, cy: op.shape.cyMm, r: op.shape.radiusMm + offset } }
            : {}),
        },
      ];
    }
    case 'drill':
      return op.points.map((p) => ({
        points: [[p.xMm, p.yMm] as Point2],
        closed: false,
        depthMm: op.depthMm,
        operation: index,
        drill: true,
        ...(op.peckMm !== undefined ? { peckMm: op.peckMm } : {}),
      }));
    case 'pocket': {
      const step = (spec.tool.diameterMm * op.stepoverPercent) / 100;
      const paths: CutPath[] = [];
      for (let k = 0; ; k++) {
        const path = shapePaths(op.shape, -r - k * step);
        if (!path) break;
        paths.push({ ...path, depthMm: op.depthMm, operation: index });
        if (k > 10_000) break;
      }
      if (paths.length === 0) {
        diags.push({
          severity: 'error',
          code: 'SHAPE_TOO_SMALL',
          message: 'Pocket is smaller than the tool',
          operation: index,
        });
      }
      // Cut from the centre outwards.
      return paths.reverse();
    }
    case 'engrave-svg': {
      let parsed;
      try {
        parsed = svgToPolylines(op.svg);
      } catch (err) {
        diags.push({
          severity: 'error',
          code: 'SVG_INVALID',
          message: err instanceof Error ? err.message : String(err),
          operation: index,
        });
        return [];
      }
      const w = parsed.maxX - parsed.minX;
      const h = parsed.maxY - parsed.minY;
      const scale = w > 0 ? op.widthMm / w : 1;
      const origin = center(w * scale, h * scale, op.placement);
      return parsed.polylines.map((pl) => ({
        points: pl.map(
          ([x, y]) =>
            [(x - parsed.minX) * scale + origin.x, (y - parsed.minY) * scale + origin.y] as Point2,
        ),
        closed: pl.length > 2 && samePoint(pl[0] ?? [0, 0], pl[pl.length - 1] ?? [1, 1]),
        depthMm: op.depthMm,
        operation: index,
      }));
    }
    case 'engrave-artwork': {
      let geometry;
      try {
        geometry = layoutGeometry(
          artworkGeometry(op.svg, op.widthMm),
          op.copies,
          op.layout,
          op.texts,
          op.drawnLines,
        );
      } catch (err) {
        diags.push({
          severity: 'error',
          code: 'SVG_INVALID',
          message: err instanceof Error ? err.message : String(err),
          operation: index,
        });
        return [];
      }
      const origin = center(geometry.widthMm, geometry.heightMm, op.placement);
      const sb = spec.stock.spoilboard;
      const result = artworkToolpaths(geometry, {
        tool: spec.tool,
        depthMm: op.depthMm,
        depthPerPassMm: spec.cutting.depthPerPassMm,
        stepoverPercent: op.stepoverPercent,
        modes: op.regionModes,
        defaultMode: op.defaultMode,
        throughDepthMm: sb
          ? spec.stock.thicknessMm + Math.min(op.overcutMm, sb.cutThroughAllowanceMm)
          : null,
        stockThicknessMm: spec.stock.thicknessMm,
        tabs: op.tabs,
        regionDepthMm: Object.fromEntries(
          Object.entries(op.regionDepthMm).map(([k, v]) => [Number(k), v]),
        ),
        regionTabs: Object.fromEntries(
          Object.entries(op.regionTabs).map(([k, v]) => [
            Number(k),
            Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)),
          ]),
        ),
        partOrder: op.partOrder,
        leadPoints: Object.fromEntries(
          Object.entries(op.leadPoints).map(([k, v]) => [Number(k), v as Point2[]]),
        ),
        finishMm: op.finishMm,
        regionFinishMm: Object.fromEntries(
          Object.entries(op.regionFinishMm).map(([k, v]) => [Number(k), v]),
        ),
        startPoints: Object.fromEntries(
          Object.entries(op.startPoints).map(([k, v]) => [Number(k), v as Point2[]]),
        ),
        tabPoints: Object.fromEntries(
          Object.entries(op.tabPoints).map(([k, v]) => [Number(k), v as Point2[]]),
        ),
        lineStarts: Object.fromEntries(
          Object.entries(op.lineStarts).map(([k, v]) => [Number(k), v as Point2]),
        ),
        cornerOvercuts: Object.fromEntries(
          Object.entries(op.cornerOvercuts).map(([k, v]) => [Number(k), v as Point2[]]),
        ),
        regionStartDepthMm: Object.fromEntries(
          Object.entries(op.regionStartDepthMm).map(([k, v]) => [Number(k), v]),
        ),
        regionPocketing: Object.fromEntries(
          Object.entries(op.regionPocketing).map(([k, v]) => [Number(k), v]),
        ),
        regionThread: Object.fromEntries(
          Object.entries(op.regionThread).map(([k, v]) => [Number(k), v]),
        ),
        regionChamferMm: Object.fromEntries(
          Object.entries(op.regionChamferMm).map(([k, v]) => [Number(k), v]),
        ),
        chamferOnly: op.chamferOnly,
        finishElsewhere: op.finishElsewhere,
        finishOnly: op.finishOnly,
        restAfterMm: Object.fromEntries(
          Object.entries(op.restAfterMm).map(([k, v]) => [Number(k), v]),
        ),
        pocketOnly: op.pocketOnly,
        regionSide: Object.fromEntries(
          Object.entries(op.regionSide).map(([k, v]) => [Number(k), v]),
        ),
        lineSides: Object.fromEntries(Object.entries(op.lineSides).map(([k, v]) => [Number(k), v])),
        outerOnly: op.outerOnly,
        skipLines: op.skipLines,
        ...(op.vcarveFloorStepMm !== undefined ? { vcarveFloorStepMm: op.vcarveFloorStepMm } : {}),
        lineDepthMm: Object.fromEntries(
          Object.entries(op.lineDepthMm).map(([k, v]) => [Number(k), v]),
        ),
      });
      for (const d of result.diagnostics) {
        diags.push({ severity: d.severity, code: d.code, message: d.message, operation: index });
      }
      return result.paths.map((p) => ({
        points: p.points.map(([x, y]) => [x + origin.x, y + origin.y] as Point2),
        ...(spec.cutting.arcs && p.closed ? roundLoop(p.points, origin) : {}),
        closed: p.closed,
        depthMm: p.depthMm,
        operation: index,
        ...(p.object ? { object: `${index}:${p.object}` } : {}),
        stage: index * 1e15 + p.stage,
        ...(p.object && op.objectOrder[p.object]
          ? { rank: rankOf(op.objectOrder[p.object]!) }
          : {}),
        singlePass: p.singlePass,
        ...(p.drill ? { drill: true } : {}),
        ...(p.thread ? { thread: p.thread } : {}),
        ...(p.through ? { through: true } : {}),
        ...(p.cutSide ? { cutSide: p.cutSide } : {}),
        ...(p.tabs ? { tabs: p.tabs, tabTopDepthMm: p.tabTopDepthMm! } : {}),
        ...(p.tabRound ? { tabRound: true } : {}),
        ...(p.fixedStart ? { fixedStart: true } : {}),
        ...(p.finish ? { finish: true } : {}),
        ...(p.entryRamp ? { entryRamp: true } : {}),
        ...(p.leadFrom
          ? { leadFrom: [p.leadFrom[0] + origin.x, p.leadFrom[1] + origin.y] as Point2 }
          : {}),
        ...(p.rampFromMm !== undefined ? { rampFromMm: p.rampFromMm } : {}),
        ...(p.startDepthMm ? { startDepthMm: p.startDepthMm } : {}),
        ...(p.clearArea
          ? {
              clearArea: {
                // Unique per operation as well as per hole.
                id: index * 1e6 + p.clearArea.id,
                loops: p.clearArea.loops.map((loop) =>
                  loop.map(([x, y]) => [x + origin.x, y + origin.y] as Point2),
                ),
              },
            }
          : {}),
      }));
    }
  }
}

interface Move {
  to: Point2;
  length: number;
  /** The stretch ending at `to` lies on a tab. */
  onTab: boolean;
  /** Arc length along the path at the start of the move. */
  s: number;
}

function plainMoves(pts: Point2[]): Move[] {
  const out: Move[] = [];
  let s = 0;
  for (let k = 1; k < pts.length; k++) {
    const length = dist(pts[k - 1]!, pts[k]!);
    out.push({ to: pts[k]!, length, onTab: false, s });
    s += length;
  }
  return out;
}

/**
 * Where arc length `s` lies within a tab: 0 at its start, 1 at its end; null outside all tabs.
 * A tab that ends past the path length continues at the path start.
 */
function tabPhase(tabs: [number, number][], s: number, length: number): number | null {
  for (const [a, b] of tabs) {
    for (const at of [s, s + length]) {
      if (at > a + 1e-9 && at < b - 1e-9) return (at - a) / (b - a);
    }
  }
  return null;
}

/** Splits the path at tab boundaries (arc length) so tabs can be cut at another height. */
function tabMoves(pts: Point2[], tabs: [number, number][]): Move[] {
  const length = pathLength(pts);
  const cuts = tabs
    .flatMap(([a, b]) => [a, b, b - length])
    .filter((c) => c > 0 && c < length)
    .sort((a, b) => a - b);
  const out: Move[] = [];
  let s = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!;
    const b = pts[k]!;
    const len = dist(a, b);
    let from = 0;
    for (const c of cuts) {
      if (c <= s + 1e-9 || c >= s + len - 1e-9) continue;
      const t = (c - s) / len;
      const to: Point2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const mid = s + ((from + t) / 2) * len;
      out.push({
        to,
        length: (t - from) * len,
        onTab: tabPhase(tabs, mid, length) !== null,
        s: s + from * len,
      });
      from = t;
    }
    const mid = s + ((from + 1) / 2) * len;
    out.push({
      to: b,
      length: (1 - from) * len,
      onTab: tabPhase(tabs, mid, length) !== null,
      s: s + from * len,
    });
    s += len;
  }
  return out;
}

/** Tab intervals of a closed path of length `total` after its start moved `s` along it. */
function shiftTabs(tabs: [number, number][], s: number, total: number): [number, number][] {
  return tabs
    .map(([a, b]): [number, number] => {
      const from = (((a - s) % total) + total) % total;
      return [from, from + (b - a)];
    })
    .sort((p, q) => p[0] - q[0]);
}

/** Longest XY step of a rounded tab's rise and fall. */
const ROUND_TAB_STEP_MM = 0.2;

/** How far a polygon may stray from its circle to be cut as an arc (mm). */
const ARC_TOLERANCE_MM = 0.02;

/**
 * The circle through the points of a closed loop (least squares), if all of them lie within
 * the arc tolerance of it. Unlike the mean of the points, the fit does not drift towards a side
 * with more points.
 */
function fitCircle(loop: Point2[]): { cx: number; cy: number; r: number } | null {
  const pts = loop.slice(0, -1);
  if (pts.length < 8) return null;
  // Shift to the mean for numerical stability, then solve x² + y² + D x + E y + F = 0.
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let sxx = 0,
    sxy = 0,
    syy = 0,
    sxz = 0,
    syz = 0;
  for (const [px, py] of pts) {
    const x = px - mx;
    const y = py - my;
    const z = x * x + y * y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    sxz += x * z;
    syz += y * z;
  }
  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) < 1e-12) return null;
  // With centred coordinates the centre (a, b) solves [sxx sxy; sxy syy] [a b] = [sxz syz] / 2.
  const a = (sxz * syy - syz * sxy) / (2 * det);
  const b = (syz * sxx - sxz * sxy) / (2 * det);
  const radii = pts.map(([x, y]) => Math.hypot(x - mx - a, y - my - b));
  const r = radii.reduce((acc, v) => acc + v, 0) / radii.length;
  if (!radii.every((v) => Math.abs(v - r) <= ARC_TOLERANCE_MM)) return null;
  return { cx: mx + a, cy: my + b, r };
}

/**
 * A closed drawing path that is a circle drawn as many short segments (a DXF circle after
 * parsing, or its offset): its circle in work coordinates, so it can be cut as G2 or G3. A
 * polygon with few corners (an octagon) also has its corners on a circle; it stays a polygon
 * because its sides stray further than the tolerance from the arc.
 */
function roundLoop(points: Point2[], origin: { x: number; y: number }): Pick<CutPath, 'circle'> {
  const c = fitCircle(points);
  if (!c) return {};
  for (let i = 1; i < points.length; i++) {
    const chord = dist(points[i - 1]!, points[i]!);
    if ((chord * chord) / (8 * c.r) > ARC_TOLERANCE_MM) return {};
  }
  return { circle: { cx: c.cx + origin.x, cy: c.cy + origin.y, r: c.r } };
}

/**
 * A closed path made to start where the tool stands (Estlcam `Anfahroptimierung`): at the point
 * of the path nearest to `from`, also inside a segment. A start inside a tab moves to its end.
 * Full circles start on the circle, so their arc stays exact. Tabs keep their place.
 */
function enterNear(path: CutPath, from: Point2): CutPath {
  const pts = path.points;
  const length = pathLength(pts);
  if (length <= 0) return path;
  let s = arcPositionOf(pts, from);
  if (path.tabs) {
    for (const [a, b] of path.tabs) {
      if ((s > a && s < b) || (s + length > a && s + length < b)) s = b % length;
    }
  }
  if (path.circle) {
    const { cx, cy, r } = path.circle;
    const [x, y] = pointAtLength(pts, s);
    const start = Math.atan2(y - cy, x - cx);
    const ccw = signedArea(pts) > 0;
    const n = pts.length - 1;
    const points: Point2[] = [];
    for (let i = 0; i <= n; i++) {
      const a = start + ((ccw ? 1 : -1) * i * 2 * Math.PI) / n;
      points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return { ...path, points };
  }
  if (s < 1e-6 || length - s < 1e-6) return path;
  const points = loopFrom(pts, s);
  if (!path.tabs) return { ...path, points };
  const tabs = path.tabs.map(([a, b]): [number, number] => {
    const from = (((a - s) % length) + length) % length;
    return [from, from + (b - a)];
  });
  return { ...path, points, tabs };
}

/**
 * Orders paths by stage, and within a stage greedily by nearest start point (reversing open paths
 * when shorter).
 */
/** Signed area of a closed loop: positive when it runs counter-clockwise. */
function signedArea(points: Point2[]): number {
  let a = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const p = points[i]!;
    const q = points[i + 1]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Climb or conventional direction for contours with a known side (clockwise spindle). */
function applyDirection(path: CutPath, direction: 'as-drawn' | 'climb' | 'conventional'): CutPath {
  if (direction === 'as-drawn' || !path.closed || !path.cutSide || path.points.length < 4) {
    return path;
  }
  const wantCcw = (path.cutSide === 'outside') === (direction === 'climb');
  if (signedArea(path.points) > 0 === wantCcw) return path;
  const points = [...path.points].reverse();
  if (!path.tabs) return { ...path, points };
  // Tab intervals are arc lengths from the start; the reversed loop starts at the same point.
  let length = 0;
  for (let i = 0; i + 1 < path.points.length; i++)
    length += dist(path.points[i]!, path.points[i + 1]!);
  const tabs = path.tabs
    .map(([a, b]): [number, number] =>
      length - b < 0 ? [2 * length - b, 2 * length - a] : [length - b, length - a],
    )
    .sort((p, q) => p[0] - q[0]);
  return { ...path, points, tabs };
}

/** Where the lead-in starts: `lead` mm from the contour start, on the waste side. */
function leadInPoint(path: CutPath, lead: number): Point2 | null {
  const pts = path.points;
  if (lead <= 0 || !path.closed || !path.cutSide || path.drill || pts.length < 4) return null;
  const a = pts[0]!;
  const b = pts[1]!;
  const len = dist(a, b);
  if (len < 1e-9) return null;
  const tx = (b[0] - a[0]) / len;
  const ty = (b[1] - a[1]) / len;
  const ccw = signedArea(pts) > 0;
  // Counter-clockwise: the inside is on the left of the travel direction.
  const wasteLeft = (path.cutSide === 'inside') === ccw;
  const nx = wasteLeft ? -ty : ty;
  const ny = wasteLeft ? tx : -tx;
  return [a[0] + nx * lead, a[1] + ny * lead];
}

/** Spacing of the points tested along a joining move (mm). */
const LINK_SAMPLE_MM = 0.2;

/**
 * Whether `next` can continue `previous` without lifting: both are closed single-level rings of
 * the same hole, `next` is not shallower, and the straight move between them stays inside the
 * area where the tool centre only removes waste of that hole.
 */
function canLink(previous: CutPath, next: CutPath): boolean {
  const area = previous.clearArea;
  if (!area || next.clearArea?.id !== area.id) return false;
  if (!previous.closed || !next.closed || !previous.singlePass || !next.singlePass) return false;
  if (next.depthMm < previous.depthMm - 1e-9) return false;
  const from = previous.points[0];
  const to = next.points[0];
  if (!from || !to) return false;
  const length = dist(from, to);
  const steps = Math.ceil(length / LINK_SAMPLE_MM);
  // The ends lie on rings (valid tool positions); the points between must lie in the area.
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const p: Point2 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    // Even-odd over the loops of the area, so a separate island stays out.
    const inside = area.loops.filter((loop) => pointInPolygon(p, loop)).length % 2 === 1;
    if (!inside) return false;
  }
  return true;
}

/**
 * Estlcam's machining order: positive numbers first from the smallest up, then the objects set to
 * automatic (0), then the negative ones from the most negative up.
 */
export const rankOf = (order: number): number =>
  order > 0 ? order - 1e6 : order < 0 ? 1e6 + order : 0;

function orderPaths(paths: CutPath[]): CutPath[] {
  // Within one operation (stage / 1e15) the order number of an object comes before its stage.
  const groups = new Map<string, { key: [number, number, number]; paths: CutPath[] }>();
  for (const p of paths) {
    const stage = p.stage ?? 0;
    const id = `${p.rank ?? 0}|${stage}`;
    const group = groups.get(id) ?? {
      key: [Math.floor(stage / 1e15), p.rank ?? 0, stage] as [number, number, number],
      paths: [],
    };
    group.paths.push(p);
    groups.set(id, group);
  }
  const sorted = [...groups.values()].sort(
    ({ key: a }, { key: b }) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2],
  );
  const out: CutPath[] = [];
  let cursor: Point2 = [0, 0];
  for (const { paths: group } of sorted) {
    const ordered = orderStage(group, cursor);
    out.push(...ordered);
    const last = ordered[ordered.length - 1];
    cursor = last?.points[last.points.length - 1] ?? cursor;
  }
  return out;
}

/**
 * Closed contours cut in steps whose start the operator did not choose begin where the tool
 * stands. Pocket rings (one pass each) keep theirs: rings of one hole are joined at their starts.
 */
const movableStart = (p: CutPath) =>
  p.closed && (!p.singlePass || p.finish) && !p.fixedStart && !p.drill && p.points.length >= 4;

function orderStage(paths: CutPath[], start: Point2): CutPath[] {
  const remaining = [...paths];
  const out: CutPath[] = [];
  let cursor: Point2 = start;
  while (remaining.length > 0) {
    let best = 0;
    let bestDist = Infinity;
    let reverse = false;
    remaining.forEach((p, i) => {
      const s = p.points[0];
      const e = p.points[p.points.length - 1];
      if (!s || !e) return;
      const ds = movableStart(p)
        ? dist(cursor, pointAtLength(p.points, arcPositionOf(p.points, cursor)))
        : dist(cursor, s);
      if (ds < bestDist) [best, bestDist, reverse] = [i, ds, false];
      const de = dist(cursor, e);
      // An open path with a start point (Estlcam Startpunkt) keeps its direction.
      if (!p.closed && !p.fixedStart && de < bestDist) [best, bestDist, reverse] = [i, de, true];
    });
    const [picked] = remaining.splice(best, 1);
    if (!picked) break;
    const path = reverse
      ? { ...picked, points: [...picked.points].reverse() }
      : movableStart(picked)
        ? enterNear(picked, cursor)
        : picked;
    out.push(path);
    cursor = path.points[path.points.length - 1] ?? cursor;
  }
  return out;
}

/**
 * Deterministic CAM: validates a machining spec and generates GRBL-compatible G-code.
 * Same input always yields byte-identical output.
 */
export function generateJob(input: MachiningSpecInput): CamResult {
  const diagnostics: CamDiagnostic[] = [];
  const parsed = MachiningSpecSchema.safeParse(input);
  const empty: CamResult['summary'] = {
    passes: 0,
    cutLengthMm: 0,
    rapidLengthMm: 0,
    estimatedSeconds: 0,
    bounds: null,
  };
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      diagnostics.push({
        severity: 'error',
        code: 'SPEC_INVALID',
        message: `${issue.path.join('.') || 'spec'}: ${issue.message}`,
      });
    }
    return { ok: false, spec: null, gcode: [], paths: [], diagnostics, summary: empty };
  }
  const spec = parsed.data;
  const { cutting, stock, tool } = spec;
  const r = tool.diameterMm / 2;
  // A thread mill cuts threads of a drawing only (Estlcam: "Unsuitable tool" the other way round).
  if (tool.type === 'thread-mill' && spec.operations.some((o) => o.type !== 'engrave-artwork')) {
    diagnostics.push({
      severity: 'error',
      code: 'THREAD_MILL_ONLY_THREADS',
      message: 'A thread mill cuts threads only: choose another tool for this job',
    });
    return { ok: false, spec, gcode: [], paths: [], diagnostics, summary: empty };
  }

  if (cutting.depthPerPassMm > tool.diameterMm) {
    diagnostics.push({
      severity: 'warning',
      code: 'DEEP_PASS',
      message: `Depth per pass ${fmt(cutting.depthPerPassMm)} mm exceeds the tool diameter`,
    });
  }
  if (cutting.plungeRateMmPerMin > cutting.feedRateMmPerMin) {
    diagnostics.push({
      severity: 'warning',
      code: 'FAST_PLUNGE',
      message: 'Plunge rate is higher than the feed rate',
    });
  }

  let paths: CutPath[] = [];
  // A drawing may go as deep as the spoilboard allows (Estlcam: 20 mm on 19 mm stock); each of its
  // through cuts stops at the stock plus the cut into the spoilboard.
  const deepest = (op: (typeof spec.operations)[number]) =>
    op.type === 'engrave-artwork' && stock.spoilboard
      ? stock.thicknessMm + stock.spoilboard.cutThroughAllowanceMm
      : stock.thicknessMm;
  spec.operations.forEach((op, i) => {
    if (
      op.type === 'engrave-artwork' && stock.spoilboard
        ? op.depthMm > deepest(op) + 1e-9
        : op.depthMm >= stock.thicknessMm
    ) {
      diagnostics.push({
        severity: 'error',
        code: 'DEPTH_THROUGH_STOCK',
        message:
          deepest(op) > stock.thicknessMm
            ? `Depth ${fmt(op.depthMm)} mm goes deeper than the ${fmt(stock.thicknessMm)} mm stock plus the allowed cut into the spoilboard`
            : `Depth ${fmt(op.depthMm)} mm reaches the stock thickness ${fmt(stock.thicknessMm)} mm`,
        operation: i,
      });
    }
    paths.push(...operationPaths(spec, op, i, diagnostics));
  });
  if (spec.tile) paths = tilePaths(paths, spec.tile, r, diagnostics);

  // Bounds including tool radius must stay on the stock.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minZ = 0;
  for (const p of paths) {
    minZ = Math.min(minZ, -p.depthMm);
    for (const [x, y] of p.points) {
      minX = Math.min(minX, x - r);
      minY = Math.min(minY, y - r);
      maxX = Math.max(maxX, x + r);
      maxY = Math.max(maxY, y + r);
    }
  }
  let bounds = paths.length > 0 ? { minX, minY, maxX, maxY, minZ } : null;
  // With X0 Y0 on the drawing the stock lies where the drawing put it (stockCornerMm); without
  // that its position is unknown and the outline is not checked.
  const onDrawing = spec.operations.find((o) => o.type === 'engrave-artwork' && o.zeroOnDrawing);
  const corner: readonly [number, number] | null =
    onDrawing === undefined
      ? [0, 0]
      : onDrawing.type === 'engrave-artwork'
        ? (onDrawing.stockCornerMm ?? null)
        : null;
  if (
    bounds &&
    corner &&
    (bounds.minX < corner[0] - 1e-6 ||
      bounds.minY < corner[1] - 1e-6 ||
      bounds.maxX > corner[0] + stock.widthMm + 1e-6 ||
      bounds.maxY > corner[1] + stock.depthMm + 1e-6)
  ) {
    diagnostics.push({
      severity: 'error',
      code: 'OUTSIDE_STOCK',
      message: `Toolpath (${fmt(bounds.minX)}..${fmt(bounds.maxX)} × ${fmt(bounds.minY)}..${fmt(bounds.maxY)} mm incl. tool radius) exceeds the stock ${fmt(stock.widthMm)} × ${fmt(stock.depthMm)} mm`,
    });
  }
  // A negative start level lifts an object above the stock; it must stay below the travel height.
  const highest = Math.min(...paths.map((p) => p.startDepthMm ?? 0), 0);
  if (highest < 0 && -highest >= cutting.safeZMm - 1e-9) {
    diagnostics.push({
      severity: 'error',
      code: 'START_ABOVE_SAFE_HEIGHT',
      message: `A start level of ${fmt(highest)} mm lifts an object to ${fmt(-highest)} mm above the stock, not below the ${fmt(cutting.safeZMm)} mm travel height`,
    });
  }
  if (paths.length === 0 && !diagnostics.some((d) => d.severity === 'error')) {
    diagnostics.push({
      severity: 'error',
      code: 'NOTHING_TO_CUT',
      message: 'The specification produced no toolpaths',
    });
  }
  if (diagnostics.some((d) => d.severity === 'error')) {
    return { ok: false, spec, gcode: [], paths, diagnostics, summary: { ...empty, bounds } };
  }

  paths = orderPaths(paths.map((p) => applyDirection(p, cutting.direction)));
  if (spec.tile && spec.tile.shiftMm) {
    // The tile's objects move by the tile pitch: the operator moved the board that far.
    const shift = spec.tile.shiftMm;
    paths = paths.map((p) => translatePath(p, -shift));
    if (bounds) bounds = { ...bounds, minX: bounds.minX - shift, maxX: bounds.maxX - shift };
  }
  if (spec.rotationDeg) {
    paths = paths.map((p) => rotatePath(p, spec.rotationDeg, spec.rotationCenterMm));
  }
  const safe = cutting.safeZMm;
  const lines: string[] = [
    `(Envisix CNC - ${spec.name.replace(/[()]/g, '')})`,
    `(Stock ${fmt(stock.widthMm)} x ${fmt(stock.depthMm)} x ${fmt(stock.thicknessMm)} mm ${stock.material.replace(/[()]/g, '')})`,
    `(Tool ${fmt(tool.diameterMm)} mm ${tool.type})`,
    ...(spec.tile
      ? [
          `(Tile ${spec.tile.index + 1} of ${spec.tile.count}: board X ${fmt(spec.tile.fromMm)} to ${fmt(spec.tile.toMm)} mm, moved ${fmt(spec.tile.shiftMm)} mm in -X)`,
        ]
      : []),
    '(Origin: X0 Y0 = stock front-left corner, Z0 = stock top)',
    cutting.spindleRpm
      ? `(Spindle ${fmt(cutting.spindleRpm)} rpm)`
      : '(Spindle: manual - switch it on before starting)',
    'G21 G90 G17 G94 G54',
    `G0 Z${fmt(safe)}`,
  ];
  if (cutting.spindleRpm) lines.push(`M3 S${fmt(cutting.spindleRpm)}`);

  let passes = 0;
  let cutLength = 0;
  let rapidLength = 0;
  let plungeLength = 0;
  let cursor: Point2 = [0, 0];
  // Which paths continue the previous one at depth (rings of one hole): no lift, no rapid.
  const linked = paths.map((p, i) => cutting.linkRings && i > 0 && canLink(paths[i - 1]!, p));
  const pathLines: NonNullable<CamResult['summary']['pathLines']> = [];
  for (const [pathIndex, path] of paths.entries()) {
    const fromLine = lines.length + 1;
    const step = path.drill ? (path.peckMm ?? cutting.depthPerPassMm) : cutting.depthPerPassMm;
    // A cut with a start depth (Estlcam "Starttiefe") steps down from there.
    const from = path.startDepthMm ?? 0;
    const levels = path.thread
      ? []
      : path.singlePass
        ? [path.depthMm]
        : depthLevels(step, path.depthMm - from).map((l) => l + from);
    let pts = path.points;
    const start = pts[0];
    if (!start) continue;
    const joined = linked[pathIndex] === true;
    const previous = joined ? paths[pathIndex - 1]! : null;
    if (previous) {
      // Step to the start of this ring at the depth of the last one, inside the cleared hole.
      lines.push(`G1 X${fmt(start[0])} Y${fmt(start[1])} F${fmt(cutting.feedRateMmPerMin)}`);
      cutLength += dist(cursor, start);
    } else {
      rapidLength += dist(cursor, start) + 2 * safe;
      lines.push(`G0 X${fmt(start[0])} Y${fmt(start[1])}`);
      lines.push(`G0 Z${fmt(Math.min(1, safe))}`);
      if (from > 0 && !path.drill) {
        // Above the start depth the material is gone (a pocket cut before, or the operator's
        // start depth): rapid to 1 mm above it, then down to it at the plunge feed.
        if (from > 1) {
          lines.push(`G0 Z${fmt(-(from - 1))}`);
          rapidLength += from - 1;
        }
        lines.push(`G1 Z${fmt(-from)} F${fmt(cutting.plungeRateMmPerMin)}`);
        plungeLength += Math.min(from, 1) + Math.min(1, safe);
      }
    }
    if (path.thread) {
      // Climb milling with a clockwise spindle: inside the tool turns counter-clockwise (G3),
      // outside clockwise (G2). A right-hand thread then rises inside and falls outside; a
      // left-hand one the other way. Each turn moves one pitch; a falling helix starts above the
      // top so that it ends at the depth.
      const { radiusMm: tr, pitchMm: pitch, outside = false, left = false } = path.thread;
      const [cx, cy] = pts[pts.length - 1]!;
      const bottom = path.depthMm;
      const turns = Math.max(1, Math.ceil((bottom - from) / pitch));
      const rising = outside === left;
      const top = bottom - turns * pitch;
      lines.push(`G1 Z${fmt(-(rising ? bottom : top))} F${fmt(cutting.plungeRateMmPerMin)}`);
      plungeLength +=
        Math.max(0, (rising ? bottom : top) - from) + (from === 0 ? Math.min(1, safe) : 0);
      lines.push(`G1 X${fmt(cx + tr)} Y${fmt(cy)} F${fmt(cutting.feedRateMmPerMin)}`);
      for (let k = 1; k <= turns; k++) {
        const z = rising ? bottom - k * pitch : top + k * pitch;
        lines.push(
          `${outside ? 'G2' : 'G3'} X${fmt(cx + tr)} Y${fmt(cy)} Z${fmt(-z)} I${fmt(-tr)} J0`,
        );
      }
      lines.push(`G1 X${fmt(start[0])} Y${fmt(start[1])}`);
      cutLength += 2 * tr + turns * Math.hypot(2 * Math.PI * tr, pitch);
      passes++;
    }
    let previousDepth = previous ? previous.depthMm : from;
    const rampOn = cutting.rampMm > 0 || cutting.rampAngleDeg > 0;
    // Contours cut in steps ramp; so does the first ring of each depth of a pocket or hole
    // (Estlcam enters a pocket on a spiral instead of plunging).
    const canRamp =
      rampOn &&
      path.closed &&
      !path.drill &&
      !path.leadFrom &&
      (!path.singlePass || path.entryRamp === true);
    const leadPoint =
      path.leadFrom ?? (canRamp || joined ? null : leadInPoint(path, cutting.leadInMm));
    /** Tab intervals on `pts` as it turns from pass to pass. */
    let tabsNow = path.tabs;
    const total = path.closed ? pathLength(pts) : 0;
    for (const level of levels) {
      passes++;
      const tabTop = path.tabTopDepthMm;
      const lifts = Boolean(tabsNow && tabTop !== undefined && level > tabTop + 1e-9);
      // A pass below the tab top never starts on a tab: the tool would go down into it.
      if (lifts && tabsNow && tabPhase(tabsNow, 1e-6, total) !== null) {
        const out = tabsNow.find(([a0, b0]) => a0 < 1e-6 || b0 > total)!;
        const s0 = out[1] % total;
        pts = loopFrom(pts, s0);
        tabsNow = shiftTabs(tabsNow, s0, total);
      }
      const here = pts[0];
      if (!here) break;
      let moves = plainMoves(pts);
      let ramped = false;
      // With a plunge angle the ramp is as long as the step needs (Estlcam
      // `T_Eintauchstrecke`): at most one lap on a contour, any number of laps on an entry ring
      // (a helix). A fixed length stays within half the loop.
      const fromDepth = !joined && path.rampFromMm !== undefined ? path.rampFromMm : previousDepth;
      const want =
        cutting.rampAngleDeg > 0
          ? (level - fromDepth) / Math.tan((cutting.rampAngleDeg * Math.PI) / 180)
          : cutting.rampMm;
      const rampLen = path.entryRamp
        ? want
        : Math.min(want, cutting.rampAngleDeg > 0 ? total : total / 2);
      // The ramp must not run over a tab below the tab top.
      const rampFree =
        !lifts ||
        Array.from({ length: Math.ceil(rampLen / 0.5) + 1 }, (_, i) =>
          Math.min(rampLen, i * 0.5),
        ).every((at) => tabPhase(tabsNow!, at % total, total) === null);
      const helix =
        cutting.arcs && path.circle && !path.tabs?.length && canRamp && total > 0 && rampLen > 1e-6
          ? path.circle
          : undefined;
      if (helix) {
        // A circle with arcs on enters on a helix of whole laps (G2 or G3 with Z), so the arc
        // at depth starts where the helix ends. Whole laps make the ramp no steeper than asked.
        if (fromDepth > previousDepth || previousDepth === 0) {
          lines.push(`G1 Z${fmt(-fromDepth)} F${fmt(cutting.plungeRateMmPerMin)}`);
          plungeLength += fromDepth - previousDepth + (previousDepth === 0 ? Math.min(1, safe) : 0);
          previousDepth = fromDepth;
        }
        const lap = 2 * Math.PI * helix.r;
        const laps = Math.max(1, Math.ceil(rampLen / lap - 1e-9));
        const ccw = signedArea(pts) > 0;
        const [x0, y0] = pts[0]!;
        for (let i = 1; i <= laps; i++) {
          const zi = previousDepth + ((level - previousDepth) * i) / laps;
          lines.push(
            `${ccw ? 'G3' : 'G2'} X${fmt(x0)} Y${fmt(y0)} Z${fmt(-zi)} I${fmt(helix.cx - x0)} J${fmt(helix.cy - y0)}${i === 1 ? ` F${fmt(cutting.plungeRateMmPerMin)}` : ''}`,
          );
        }
        cutLength += laps * lap;
        plungeLength += level - previousDepth;
      } else if (canRamp && pts.length >= 3 && total > 0 && rampLen > 1e-6 && rampFree) {
        // Ramp down along the loop, then cut the loop from the end of the ramp and finish with
        // the ramp stretch at full depth. The next pass starts there.
        if (fromDepth > previousDepth || previousDepth === 0) {
          // Down to the cut surface first: the top, or the floor of the depth cleared before.
          lines.push(`G1 Z${fmt(-fromDepth)} F${fmt(cutting.plungeRateMmPerMin)}`);
          plungeLength += fromDepth - previousDepth + (previousDepth === 0 ? Math.min(1, safe) : 0);
          previousDepth = fromDepth;
        }
        let acc = 0;
        let k = 0;
        let end: Point2 = pts[0]!;
        for (let i = 0, guard = 0; guard < 1e6; guard++) {
          const seg = dist(pts[i]!, pts[i + 1]!);
          if (acc + seg >= rampLen - 1e-9) {
            const t = seg > 0 ? (rampLen - acc) / seg : 0;
            end = [
              pts[i]![0] + (pts[i + 1]![0] - pts[i]![0]) * t,
              pts[i]![1] + (pts[i + 1]![1] - pts[i]![1]) * t,
            ];
            k = i;
            lines.push(
              `G1 X${fmt(end[0])} Y${fmt(end[1])} Z${fmt(-level)} F${fmt(cutting.plungeRateMmPerMin)}`,
            );
            break;
          }
          acc += seg;
          const target = pts[i + 1]!;
          const zNow = previousDepth + ((level - previousDepth) * acc) / rampLen;
          lines.push(
            `G1 X${fmt(target[0])} Y${fmt(target[1])} Z${fmt(-zNow)} F${fmt(cutting.plungeRateMmPerMin)}`,
          );
          // Another lap: the last point equals the first.
          i = i + 2 < pts.length ? i + 1 : 0;
        }
        cutLength += rampLen;
        plungeLength += level - previousDepth;
        // Loop from the end of the ramp: rest of the loop, then the ramp stretch again.
        const rotated: Point2[] = [end, ...pts.slice(k + 1), ...pts.slice(1, k + 1), end];
        if (tabsNow) tabsNow = shiftTabs(tabsNow, rampLen % total, total);
        pts = rotated;
        moves = plainMoves(pts);
        ramped = true;
      } else if (path.drill && previousDepth > 0) {
        // Peck: retract to clear the chips, then rapid down to just above the last depth.
        lines.push(`G0 Z${fmt(Math.min(1, safe))}`);
        lines.push(`G0 Z${fmt(-Math.max(0, previousDepth - 0.5))}`);
        rapidLength += 2 * previousDepth;
        lines.push(`G1 Z${fmt(-level)} F${fmt(cutting.plungeRateMmPerMin)}`);
        plungeLength += level - previousDepth + 0.5;
      } else if (leadPoint) {
        // Approach from the waste side: plunge away from the contour, then cut onto it.
        if (previousDepth > 0) {
          lines.push(`G0 Z${fmt(Math.min(1, safe))}`);
          rapidLength += 2 * previousDepth;
        }
        lines.push(`G0 X${fmt(leadPoint[0])} Y${fmt(leadPoint[1])}`);
        lines.push(`G1 Z${fmt(-level)} F${fmt(cutting.plungeRateMmPerMin)}`);
        lines.push(`G1 X${fmt(here[0])} Y${fmt(here[1])} F${fmt(cutting.feedRateMmPerMin)}`);
        cutLength += dist(leadPoint, here);
        plungeLength += level - previousDepth + (previousDepth === 0 ? Math.min(1, safe) : 0);
      } else if (joined && Math.abs(level - previousDepth) < 1e-9) {
        // Same depth as the ring before: already there.
      } else if (
        rampOn &&
        cutting.rampAngleDeg > 0 &&
        !path.closed &&
        !path.drill &&
        !joined &&
        !path.tabs?.length &&
        pts.length >= 2 &&
        level - previousDepth > 1e-9
      ) {
        // An open path (a pocket row, an engraved line) goes down on a ramp out and back along
        // its first stretch, half the step each way, as Estlcam does, instead of plunging.
        if (previousDepth === 0) {
          lines.push(`G1 Z0 F${fmt(cutting.plungeRateMmPerMin)}`);
          plungeLength += Math.min(1, safe);
        }
        const half = Math.min(
          (level - previousDepth) / Math.tan((cutting.rampAngleDeg * Math.PI) / 180) / 2,
          pathLength(pts) / 2,
        );
        const out = pointAtLength(pts, half);
        const mid = previousDepth + (level - previousDepth) / 2;
        lines.push(
          `G1 X${fmt(out[0])} Y${fmt(out[1])} Z${fmt(-mid)} F${fmt(cutting.plungeRateMmPerMin)}`,
          `G1 X${fmt(here[0])} Y${fmt(here[1])} Z${fmt(-level)}`,
        );
        cutLength += 2 * half;
        plungeLength += level - previousDepth;
      } else {
        lines.push(`G1 Z${fmt(-level)} F${fmt(cutting.plungeRateMmPerMin)}`);
        plungeLength += level - previousDepth + (previousDepth === 0 ? Math.min(1, safe) : 0);
      }
      previousDepth = level;
      let first = true;
      // Over tabs the tool lifts to the tab top on passes below it, and goes back down after.
      const lift = lifts ? tabTop! : null;
      let z = level;
      const arcCircle = cutting.arcs && !ramped && !path.tabs?.length ? path.circle : undefined;
      if (arcCircle) {
        // One full-circle arc from the start point, I and J relative to it. Counter-clockwise is G3.
        const ccw = signedArea(pts) > 0;
        const [x0, y0] = pts[0]!;
        lines.push(
          `${ccw ? 'G3' : 'G2'} X${fmt(x0)} Y${fmt(y0)} I${fmt(arcCircle.cx - x0)} J${fmt(arcCircle.cy - y0)} F${fmt(cutting.feedRateMmPerMin)}`,
        );
        cutLength += 2 * Math.PI * arcCircle.r;
      }
      const cutMoves = arcCircle
        ? []
        : lift !== null
          ? tabMoves(pts, tabsNow!)
          : ramped
            ? moves
            : plainMoves(pts);
      const length = lift !== null && path.tabRound ? pathLength(pts) : 0;
      for (const [k, move] of cutMoves.entries()) {
        if (move.onTab && lift !== null && path.tabRound) {
          // Rounded tab (Estlcam `Prog_Sin_Tab_Kontur`): Z follows a cosine over the whole tab,
          // from the pass depth up to the tab top in its middle and back down.
          const from = lines.length;
          const steps = Math.max(1, Math.ceil(move.length / ROUND_TAB_STEP_MM));
          // The start of this move: the end of the one before, or the path start.
          const p0 = k > 0 ? cutMoves[k - 1]!.to : pts[0]!;
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const phase = tabPhase(tabsNow!, move.s + t * move.length - 1e-7, length) ?? 1;
            const zAt = level - ((level - lift) * (1 - Math.cos(2 * Math.PI * phase))) / 2;
            const x = p0[0] + (move.to[0] - p0[0]) * t;
            const y = p0[1] + (move.to[1] - p0[1]) * t;
            lines.push(
              `G1 X${fmt(x)} Y${fmt(y)} Z${fmt(-zAt)}${lines.length === from && first ? ` F${fmt(cutting.feedRateMmPerMin)}` : ''}`,
            );
            plungeLength += Math.abs(zAt - z);
            z = zAt;
          }
          cutLength += move.length;
          first = false;
          continue;
        }
        const want = move.onTab && lift !== null ? lift : level;
        if (Math.abs(want - z) > 1e-9) {
          lines.push(`G1 Z${fmt(-want)} F${fmt(cutting.plungeRateMmPerMin)}`);
          plungeLength += Math.abs(want - z);
          z = want;
          first = true;
        }
        cutLength += move.length;
        lines.push(
          `G1 X${fmt(move.to[0])} Y${fmt(move.to[1])}${first ? ` F${fmt(cutting.feedRateMmPerMin)}` : ''}`,
        );
        first = false;
      }
      // Open paths: next pass runs back the other way; closed paths start where they ended.
      // An open path with a start point always runs from its start: back there in the air.
      if (!path.closed && path.fixedStart) {
        if (level !== levels[levels.length - 1]) {
          const back = pts[0]!;
          const end = pts[pts.length - 1]!;
          lines.push(`G0 Z${fmt(safe)}`, `G0 X${fmt(back[0])} Y${fmt(back[1])}`);
          lines.push(`G0 Z${fmt(Math.min(1, safe))}`);
          rapidLength += level + safe + dist(end, back) + safe - Math.min(1, safe);
          previousDepth = 0;
        }
      } else if (!path.closed) pts = [...pts].reverse();
    }
    // The next ring of the same hole continues from here at depth: no lift.
    if (linked[pathIndex + 1] !== true) lines.push(`G0 Z${fmt(safe)}`);
    cursor = (!path.closed && path.fixedStart ? pts[pts.length - 1] : pts[0]) ?? cursor;
    if (cutting.arcs) {
      // Rounded corners and curves come out as G2 and G3, as in Estlcam's files.
      const fitted = fitArcs(lines, fromLine - 1);
      lines.length = fromLine - 1;
      lines.push(...fitted);
    }
    if (lines.length >= fromLine) {
      pathLines.push({
        ...(path.object ? { object: path.object } : {}),
        operation: path.operation,
        fromLine,
        toLine: lines.length,
      });
    }
  }
  if (cutting.spindleRpm) lines.push('M5');
  lines.push('G0 X0 Y0');
  lines.push('M30');
  rapidLength += dist(cursor, [0, 0]);

  const estimatedSeconds =
    (cutLength / cutting.feedRateMmPerMin) * 60 +
    (plungeLength / cutting.plungeRateMmPerMin) * 60 +
    (rapidLength / 1500) * 60;

  return {
    ok: true,
    spec,
    gcode: lines,
    paths,
    diagnostics,
    summary: {
      passes,
      cutLengthMm: cutLength,
      rapidLengthMm: rapidLength,
      estimatedSeconds,
      bounds,
      pathLines,
      tabs: paths.flatMap((p) =>
        p.tabs && p.tabTopDepthMm !== undefined
          ? p.tabs.map(([a, b]) => {
              const [x, y] = pointAtLength(p.points, ((a + b) / 2) % pathLength(p.points));
              const round = (v: number) => Math.round(v * 1000) / 1000;
              return { x: round(x), y: round(y), topZ: round(-p.tabTopDepthMm!) };
            })
          : [],
      ),
    },
  };
}

/**
 * Keeps the objects of one tile (a job larger than the machine, cut in parts with the board moved
 * between them, B-36). An object belongs to the tile its whole cut lies in, tool radius included;
 * an object across the tile edge is an error, because cutting it in two halves would leave a
 * step where the halves meet.
 */
function tilePaths(
  paths: CutPath[],
  tile: { index: number; count: number; fromMm: number; toMm: number },
  r: number,
  diagnostics: CamDiagnostic[],
): CutPath[] {
  const groups = new Map<string, CutPath[]>();
  paths.forEach((p, i) => {
    const key = p.object ?? `path ${i}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  });
  const kept: CutPath[] = [];
  for (const [key, group] of groups) {
    const xs = group.flatMap((p) => p.points.map((q) => q[0]));
    const lo = Math.min(...xs) - r;
    const hi = Math.max(...xs) + r;
    if (lo >= tile.fromMm - 1e-6 && hi <= tile.toMm + 1e-6) kept.push(...group);
    else if (hi > tile.fromMm + 1e-6 && lo < tile.toMm - 1e-6) {
      const name = key.includes(':s')
        ? `Shape ${Number(key.split(':s')[1]) + 1}`
        : key.includes(':l')
          ? `Open line ${Number(key.split(':l')[1]) + 1}`
          : key;
      diagnostics.push({
        severity: 'error',
        code: 'TILE_SPLITS_OBJECT',
        message: `${name} (X ${fmt(lo)}..${fmt(hi)} mm) runs across the edge of tile ${tile.index + 1} (X ${fmt(tile.fromMm)}..${fmt(tile.toMm)} mm). Move it, or choose another tile width.`,
      });
    }
  }
  return kept;
}

/** Moves a path along X (tiles). */
function translatePath(path: CutPath, dx: number): CutPath {
  const move = ([x, y]: Point2): Point2 => [x + dx, y];
  return {
    ...path,
    points: path.points.map(move),
    ...(path.leadFrom ? { leadFrom: move(path.leadFrom) } : {}),
    ...(path.clearArea
      ? { clearArea: { ...path.clearArea, loops: path.clearArea.loops.map((l) => l.map(move)) } }
      : {}),
    ...(path.circle ? { circle: { ...path.circle, cx: path.circle.cx + dx } } : {}),
  };
}

/** Turns a path about `center` (angle correction for a workpiece that lies askew). */
function rotatePath(path: CutPath, deg: number, [cx0, cy0]: Point2 = [0, 0]): CutPath {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const turn = ([x, y]: Point2): Point2 => [
    cx0 + (x - cx0) * c - (y - cy0) * s,
    cy0 + (x - cx0) * s + (y - cy0) * c,
  ];
  return {
    ...path,
    points: path.points.map(turn),
    ...(path.leadFrom ? { leadFrom: turn(path.leadFrom) } : {}),
    ...(path.clearArea
      ? { clearArea: { ...path.clearArea, loops: path.clearArea.loops.map((l) => l.map(turn)) } }
      : {}),
    ...(path.circle
      ? (() => {
          const [cx, cy] = turn([path.circle.cx, path.circle.cy]);
          return { circle: { cx, cy, r: path.circle.r } };
        })()
      : {}),
  };
}
