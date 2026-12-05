import type { Pt } from './contour.ts';

/**
 * ASCII DXF import for cutting: LINE, ARC, CIRCLE, LWPOLYLINE / POLYLINE (with bulges), ELLIPSE
 * and SPLINE (through its fit points, or its control polygon) are read from the ENTITIES section,
 * converted to millimetres ($INSUNITS) and chained into closed outlines. Arcs become polylines
 * with a chord error below `CHORD_ERROR_MM`, so tool offsets stay within a few micrometres.
 * Coordinates keep the drawing's own origin, Y up.
 */
export interface DxfDrawing {
  /** Closed outlines (first point repeated at the end). */
  loops: Pt[][];
  /** Layer of each outline (parallel to `loops`). */
  loopLayers: string[];
  /** Open chains that did not close (engraved as lines, or reported). */
  lines: Pt[][];
  /** Layer of each open chain (parallel to `lines`). */
  lineLayers: string[];
  /** Layers with geometry, in order of first appearance. */
  layers: string[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Millimetres per drawing unit. */
  unitScale: number;
  /** Entity types that were skipped (e.g. TEXT, DIMENSION), with counts. */
  skipped: Record<string, number>;
  /** Free-text notes (approximated splines, unit assumptions, joins). */
  notes: string[];
}

export const CHORD_ERROR_MM = 0.01;
/** Endpoints closer than this are joined. */
const JOIN_TOLERANCE_MM = 0.01;

/** $INSUNITS codes we accept (others are treated as millimetres with a note). */
const UNIT_MM: Record<number, number> = {
  1: 25.4, // inches
  2: 304.8, // feet
  4: 1, // millimetres
  5: 10, // centimetres
  6: 1000, // metres
};

interface Pair {
  code: number;
  value: string;
}

function pairs(text: string): Pair[] {
  const lines = text.split(/\r?\n/);
  const out: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i]!.trim(), 10);
    if (!Number.isFinite(code)) throw new Error(`DXF: group code expected at line ${i + 1}`);
    out.push({ code, value: lines[i + 1]!.trim() });
  }
  return out;
}

/** Points along an arc, `a0` → `a1` in radians (counter-clockwise when a1 > a0). */
function arcPoints(cx: number, cy: number, r: number, a0: number, a1: number): Pt[] {
  const sweep = a1 - a0;
  const step = r > CHORD_ERROR_MM ? 2 * Math.acos(Math.max(-1, 1 - CHORD_ERROR_MM / r)) : Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / step));
  const angles: number[] = [];
  for (let i = 0; i <= n; i++) angles.push(a0 + (sweep * i) / n);
  // Quadrant points (0°, 90°, …) are vertices too, so the drawing's size and position are exact.
  const lo = Math.min(a0, a1);
  const hi = Math.max(a0, a1);
  for (let q = Math.ceil(lo / (Math.PI / 2)); q * (Math.PI / 2) < hi - 1e-12; q++) {
    const a = q * (Math.PI / 2);
    if (a > lo + 1e-12) angles.push(a);
  }
  angles.sort((p, q) => (sweep >= 0 ? p - q : q - p));
  return angles
    .filter((a, i) => i === 0 || Math.abs(a - angles[i - 1]!) > 1e-12)
    .map((a): Pt => [cx + r * Math.cos(a), cy + r * Math.sin(a)]);
}

/** Polyline vertices with bulges (tan of a quarter of the included angle) → points. */
function bulgePolyline(vertices: { x: number; y: number; bulge: number }[], closed: boolean): Pt[] {
  const pts: Pt[] = [];
  const count = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < count; i++) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % vertices.length]!;
    if (pts.length === 0) pts.push([a.x, a.y]);
    if (Math.abs(a.bulge) < 1e-12) {
      pts.push([b.x, b.y]);
      continue;
    }
    const theta = 4 * Math.atan(a.bulge);
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    const r = chord / (2 * Math.sin(Math.abs(theta) / 2));
    // Centre: on the perpendicular bisector, to the left for a positive bulge.
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const h = Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2)) * Math.sign(a.bulge);
    const ux = -(b.y - a.y) / chord;
    const uy = (b.x - a.x) / chord;
    const sign = Math.abs(theta) > Math.PI ? -1 : 1;
    const cx = mx + ux * h * sign;
    const cy = my + uy * h * sign;
    const a0 = Math.atan2(a.y - cy, a.x - cx);
    const arc = arcPoints(cx, cy, r, a0, a0 + theta);
    pts.push(...arc.slice(1, -1), [b.x, b.y]);
  }
  if (closed && pts.length > 1) pts.push(pts[0]!);
  return pts;
}

/** Uniform B-spline / NURBS evaluation would need knots and weights; fit points are exact. */
function splinePoints(control: Pt[], fit: Pt[], closed: boolean): Pt[] {
  const src = fit.length >= 2 ? fit : control;
  const pts = [...src];
  if (closed && pts.length > 1) pts.push(pts[0]!);
  return pts;
}

export function parseDxf(text: string): DxfDrawing {
  const all = pairs(text);
  const notes: string[] = [];
  const skipped: Record<string, number> = {};

  // Units from the header.
  let unitScale = 1;
  const unitsAt = all.findIndex((p) => p.code === 9 && p.value === '$INSUNITS');
  if (unitsAt >= 0) {
    const code = Number.parseInt(all[unitsAt + 1]?.value ?? '0', 10);
    if (UNIT_MM[code] !== undefined) unitScale = UNIT_MM[code]!;
    else if (code !== 0) notes.push(`Unknown drawing units (code ${code}); read as millimetres.`);
    else notes.push('The drawing has no units; read as millimetres.');
  } else {
    notes.push('The drawing has no units; read as millimetres.');
  }

  // ENTITIES section.
  const start = all.findIndex(
    (p, i) => p.code === 2 && p.value === 'ENTITIES' && all[i - 1]?.value === 'SECTION',
  );
  if (start < 0) throw new Error('DXF: no ENTITIES section');
  const chains: Pt[][] = [];
  const chainLayers: string[] = [];
  const closedLoops: Pt[][] = [];
  const closedLayers: string[] = [];
  let layer = '0';
  const addChain = (pts: Pt[]) => {
    chains.push(pts);
    chainLayers.push(layer);
  };
  const addClosed = (pts: Pt[]) => {
    closedLoops.push(pts);
    closedLayers.push(layer);
  };
  const addAuto = (closed: boolean, pts: Pt[]) => (closed ? addClosed(pts) : addChain(pts));

  let i = start + 1;
  const num = (p: Pair) => Number.parseFloat(p.value);
  while (i < all.length) {
    const p = all[i]!;
    if (p.code !== 0) {
      i++;
      continue;
    }
    if (p.value === 'ENDSEC') break;
    const type = p.value;
    // Collect this entity's group codes (until the next code 0).
    const body: Pair[] = [];
    let j = i + 1;
    while (j < all.length && all[j]!.code !== 0) body.push(all[j++]!);
    layer = body.find((b) => b.code === 8)?.value.trim() || '0';
    const get = (code: number) => {
      const f = body.find((b) => b.code === code);
      return f ? num(f) : undefined;
    };
    switch (type) {
      case 'LINE': {
        addChain([
          [get(10) ?? 0, get(20) ?? 0],
          [get(11) ?? 0, get(21) ?? 0],
        ]);
        break;
      }
      case 'CIRCLE': {
        addClosed(arcPoints(get(10) ?? 0, get(20) ?? 0, get(40) ?? 0, 0, 2 * Math.PI));
        break;
      }
      case 'ARC': {
        const a0 = ((get(50) ?? 0) * Math.PI) / 180;
        let a1 = ((get(51) ?? 0) * Math.PI) / 180;
        while (a1 <= a0) a1 += 2 * Math.PI;
        addChain(arcPoints(get(10) ?? 0, get(20) ?? 0, get(40) ?? 0, a0, a1));
        break;
      }
      case 'LWPOLYLINE': {
        const closed = ((get(70) ?? 0) & 1) === 1;
        const vertices: { x: number; y: number; bulge: number }[] = [];
        for (const b of body) {
          if (b.code === 10) vertices.push({ x: num(b), y: 0, bulge: 0 });
          else if (b.code === 20 && vertices.length) vertices[vertices.length - 1]!.y = num(b);
          else if (b.code === 42 && vertices.length) vertices[vertices.length - 1]!.bulge = num(b);
        }
        if (vertices.length >= 2) {
          const pts = bulgePolyline(vertices, closed);
          addAuto(closed, pts);
        }
        break;
      }
      case 'POLYLINE': {
        const closed = ((get(70) ?? 0) & 1) === 1;
        const vertices: { x: number; y: number; bulge: number }[] = [];
        // VERTEX entities follow until SEQEND.
        while (j < all.length && all[j]!.code === 0 && all[j]!.value === 'VERTEX') {
          let k = j + 1;
          const v = { x: 0, y: 0, bulge: 0 };
          while (k < all.length && all[k]!.code !== 0) {
            const q = all[k]!;
            if (q.code === 10) v.x = num(q);
            else if (q.code === 20) v.y = num(q);
            else if (q.code === 42) v.bulge = num(q);
            k++;
          }
          vertices.push(v);
          j = k;
        }
        if (all[j]?.value === 'SEQEND') {
          j++;
          while (j < all.length && all[j]!.code !== 0) j++;
        }
        if (vertices.length >= 2) {
          const pts = bulgePolyline(vertices, closed);
          addAuto(closed, pts);
        }
        break;
      }
      case 'ELLIPSE': {
        const cx = get(10) ?? 0;
        const cy = get(20) ?? 0;
        const mx = get(11) ?? 1;
        const my = get(21) ?? 0;
        const ratio = get(40) ?? 1;
        const t0 = get(41) ?? 0;
        let t1 = get(42) ?? 2 * Math.PI;
        while (t1 <= t0) t1 += 2 * Math.PI;
        const a = Math.hypot(mx, my);
        const rot = Math.atan2(my, mx);
        const n = Math.max(24, Math.ceil(((t1 - t0) * a) / 0.2));
        const pts: Pt[] = [];
        for (let s = 0; s <= n; s++) {
          const t = t0 + ((t1 - t0) * s) / n;
          const ex = a * Math.cos(t);
          const ey = a * ratio * Math.sin(t);
          pts.push([
            cx + ex * Math.cos(rot) - ey * Math.sin(rot),
            cy + ex * Math.sin(rot) + ey * Math.cos(rot),
          ]);
        }
        addAuto(Math.abs(t1 - t0 - 2 * Math.PI) < 1e-9, pts);
        break;
      }
      case 'SPLINE': {
        const closed = ((get(70) ?? 0) & 1) === 1;
        const control: Pt[] = [];
        const fit: Pt[] = [];
        for (let k = 0; k < body.length; k++) {
          const b = body[k]!;
          if (b.code === 10) control.push([num(b), num(body[k + 1] ?? { code: 20, value: '0' })]);
          if (b.code === 11) fit.push([num(b), num(body[k + 1] ?? { code: 21, value: '0' })]);
        }
        const pts = splinePoints(control, fit, closed);
        if (pts.length >= 2) {
          addAuto(closed, pts);
          if (fit.length < 2) {
            notes.push(
              'A spline was approximated by its control points; convert splines to polylines for exact shapes.',
            );
          }
        }
        break;
      }
      default:
        skipped[type] = (skipped[type] ?? 0) + 1;
    }
    i = j;
  }

  const scale = (pts: Pt[]) => pts.map(([x, y]): Pt => [x * unitScale, y * unitScale]);
  // Pieces are only joined within one layer, so a layer keeps its own outlines.
  const layers: string[] = [];
  for (const name of [...closedLayers, ...chainLayers])
    if (!layers.includes(name)) layers.push(name);
  const allLoops: Pt[][] = [];
  const loopLayers: string[] = [];
  const open: Pt[][] = [];
  const lineLayers: string[] = [];
  for (const name of layers) {
    for (const [k, pts] of closedLoops.entries()) {
      if (closedLayers[k] !== name) continue;
      allLoops.push(closeLoop(scale(pts)));
      loopLayers.push(name);
    }
    const joined = chainLoops(chains.filter((_, k) => chainLayers[k] === name).map(scale));
    for (const loop of joined.loops) {
      allLoops.push(loop);
      loopLayers.push(name);
    }
    for (const line of joined.open) {
      open.push(line);
      lineLayers.push(name);
    }
  }
  if (open.length) {
    notes.push(
      `${open.length} open contour${open.length === 1 ? '' : 's'} (not closed within ${JOIN_TOLERANCE_MM} mm); engraved as lines unless closed in the drawing.`,
    );
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const loop of [...allLoops, ...open]) {
    for (const [x, y] of loop) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (!Number.isFinite(minX))
    throw new Error('DXF: no supported geometry (lines, arcs, circles, polylines)');
  return {
    loops: allLoops,
    loopLayers,
    lines: open,
    lineLayers,
    layers,
    minX,
    minY,
    maxX,
    maxY,
    unitScale,
    skipped,
    notes,
  };
}

function closeLoop(pts: Pt[]): Pt[] {
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9 ? pts : [...pts, a];
}

/** Joins open pieces end to end (either direction) into closed loops. */
function chainLoops(pieces: Pt[][]): { loops: Pt[][]; open: Pt[][] } {
  const near = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= JOIN_TOLERANCE_MM;
  const remaining = pieces.filter((p) => p.length >= 2);
  const loops: Pt[][] = [];
  const open: Pt[][] = [];
  while (remaining.length) {
    let chain = remaining.pop()!;
    let grew = true;
    while (grew && !near(chain[0]!, chain[chain.length - 1]!)) {
      grew = false;
      const end = chain[chain.length - 1]!;
      const start = chain[0]!;
      for (let k = 0; k < remaining.length; k++) {
        const p = remaining[k]!;
        const ps = p[0]!;
        const pe = p[p.length - 1]!;
        if (near(end, ps)) chain = [...chain, ...p.slice(1)];
        else if (near(end, pe)) chain = [...chain, ...[...p].reverse().slice(1)];
        else if (near(start, pe)) chain = [...p, ...chain.slice(1)];
        else if (near(start, ps)) chain = [...[...p].reverse(), ...chain.slice(1)];
        else continue;
        remaining.splice(k, 1);
        grew = true;
        break;
      }
    }
    if (chain.length > 2 && near(chain[0]!, chain[chain.length - 1]!)) {
      chain[chain.length - 1] = chain[0]!;
      loops.push(chain);
    } else {
      open.push(chain);
    }
  }
  return { loops, open };
}

/**
 * The drawing as an SVG document in millimetres (Y flipped back by `svgToPolylines`), the input
 * format of artwork staging. Width and height are the drawing's real size.
 */
const layerAttr = (name: string | undefined) =>
  name === undefined
    ? ''
    : ` data-layer="${name.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`;

export function dxfToSvg(drawing: DxfDrawing): { svg: string; width: number; height: number } {
  const f = (v: number) => (Math.round(v * 10000) / 10000).toString();
  const pts = (loop: Pt[]) =>
    loop.map(([x, y]) => `${f(x - drawing.minX)},${f(drawing.maxY - y)}`).join(' ');
  const width = drawing.maxX - drawing.minX;
  const height = drawing.maxY - drawing.minY;
  const body = [
    ...drawing.loops.map(
      (l, i) => `<polygon${layerAttr(drawing.loopLayers[i])} points="${pts(l.slice(0, -1))}"/>`,
    ),
    ...drawing.lines.map(
      (l, i) => `<polyline${layerAttr(drawing.lineLayers[i])} points="${pts(l)}"/>`,
    ),
  ].join('');
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(width)} ${f(height)}" width="${f(width)}mm" height="${f(height)}mm">${body}</svg>`,
    width,
    height,
  };
}
