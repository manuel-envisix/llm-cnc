import type { Point2 } from './stroke-font.ts';

/**
 * Minimal SVG-to-polyline converter for engraving: <path> (M L H V C S Q T Z, absolute and
 * relative; arcs A are approximated by straight lines), <line>, <polyline>, <polygon>, <rect>,
 * <circle>, <ellipse>. Transforms, styles and text are ignored. Output is in SVG user units with
 * Y flipped (Y up), ready to be scaled.
 */
export interface SvgPolylines {
  polylines: Point2[][];
  /** `data-layer` of the element each polyline came from (null when it has none). */
  layers: (string | null)[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const NUM = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
const attr = (tag: string, name: string): number | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag);
  if (!m?.[1]) return null;
  const v = Number.parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
};
const attrText = (tag: string, name: string): string | null =>
  new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? null;

function ellipse(cx: number, cy: number, rx: number, ry: number): Point2[] {
  const n = 72;
  const pts: Point2[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}

function cubic(p0: Point2, p1: Point2, p2: Point2, p3: Point2, out: Point2[]): void {
  const n = 16;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
}

function quad(p0: Point2, p1: Point2, p2: Point2, out: Point2[]): void {
  const n = 12;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
      u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    ]);
  }
}

export function parsePathData(d: string): Point2[][] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const result: Point2[][] = [];
  let current: Point2[] = [];
  let pos: Point2 = [0, 0];
  let start: Point2 = [0, 0];
  let lastCtrl: Point2 | null = null;
  let cmd = '';
  let i = 0;
  const num = () => {
    const t = tokens[i++];
    if (t === undefined || /[a-zA-Z]/.test(t)) throw new Error('Malformed SVG path data');
    return Number(t);
  };
  const hasNum = () => i < tokens.length && !/[a-zA-Z]/.test(tokens[i] ?? 'x');
  const flush = () => {
    if (current.length > 1) result.push(current);
    current = [];
  };
  while (i < tokens.length) {
    const t = tokens[i] ?? '';
    if (/[a-zA-Z]/.test(t)) {
      cmd = t;
      i++;
    } else if (!cmd) {
      throw new Error('Path data must start with a command');
    }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const pt = (x: number, y: number): Point2 => (rel ? [pos[0] + x, pos[1] + y] : [x, y]);
    switch (C) {
      case 'M': {
        flush();
        pos = pt(num(), num());
        start = pos;
        current = [pos];
        cmd = rel ? 'l' : 'L';
        lastCtrl = null;
        break;
      }
      case 'L':
        pos = pt(num(), num());
        current.push(pos);
        lastCtrl = null;
        break;
      case 'H':
        pos = [rel ? pos[0] + num() : num(), pos[1]];
        current.push(pos);
        lastCtrl = null;
        break;
      case 'V':
        pos = [pos[0], rel ? pos[1] + num() : num()];
        current.push(pos);
        lastCtrl = null;
        break;
      case 'C': {
        const p1 = pt(num(), num());
        const p2 = pt(num(), num());
        const p3 = pt(num(), num());
        cubic(pos, p1, p2, p3, current);
        lastCtrl = p2;
        pos = p3;
        break;
      }
      case 'S': {
        const p1: Point2 = lastCtrl ? [2 * pos[0] - lastCtrl[0], 2 * pos[1] - lastCtrl[1]] : pos;
        const p2 = pt(num(), num());
        const p3 = pt(num(), num());
        cubic(pos, p1, p2, p3, current);
        lastCtrl = p2;
        pos = p3;
        break;
      }
      case 'Q': {
        const p1 = pt(num(), num());
        const p2 = pt(num(), num());
        quad(pos, p1, p2, current);
        lastCtrl = p1;
        pos = p2;
        break;
      }
      case 'T': {
        const p1: Point2 = lastCtrl ? [2 * pos[0] - lastCtrl[0], 2 * pos[1] - lastCtrl[1]] : pos;
        const p2 = pt(num(), num());
        quad(pos, p1, p2, current);
        lastCtrl = p1;
        pos = p2;
        break;
      }
      case 'A': {
        num();
        num();
        num();
        num();
        num();
        pos = pt(num(), num());
        current.push(pos);
        lastCtrl = null;
        break;
      }
      case 'Z':
        current.push(start);
        pos = start;
        flush();
        current = [pos];
        lastCtrl = null;
        break;
      default:
        throw new Error(`Unsupported SVG path command '${cmd}'`);
    }
    if (C === 'Z' && hasNum()) throw new Error('Malformed SVG path data');
  }
  flush();
  return result;
}

export function svgToPolylines(svg: string): SvgPolylines {
  const polylines: Point2[][] = [];
  const layers: (string | null)[] = [];
  const tags = svg.match(/<(path|line|polyline|polygon|rect|circle|ellipse)\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const before = polylines.length;
    const layer = attrText(tag, 'data-layer');
    const name = /^<(\w+)/.exec(tag)?.[1]?.toLowerCase();
    if (name === 'path') {
      const d = attrText(tag, 'd');
      if (d) polylines.push(...parsePathData(d));
    } else if (name === 'line') {
      polylines.push([
        [attr(tag, 'x1') ?? 0, attr(tag, 'y1') ?? 0],
        [attr(tag, 'x2') ?? 0, attr(tag, 'y2') ?? 0],
      ]);
    } else if (name === 'polyline' || name === 'polygon') {
      const nums = (attrText(tag, 'points') ?? '').match(NUM)?.map(Number) ?? [];
      const pts: Point2[] = [];
      for (let k = 0; k + 1 < nums.length; k += 2) pts.push([nums[k] ?? 0, nums[k + 1] ?? 0]);
      const first = pts[0];
      if (name === 'polygon' && first) pts.push(first);
      if (pts.length > 1) polylines.push(pts);
    } else if (name === 'rect') {
      const x = attr(tag, 'x') ?? 0;
      const y = attr(tag, 'y') ?? 0;
      const w = attr(tag, 'width') ?? 0;
      const h = attr(tag, 'height') ?? 0;
      if (w > 0 && h > 0)
        polylines.push([
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
          [x, y],
        ]);
    } else if (name === 'circle') {
      const r = attr(tag, 'r') ?? 0;
      if (r > 0) polylines.push(ellipse(attr(tag, 'cx') ?? 0, attr(tag, 'cy') ?? 0, r, r));
    } else if (name === 'ellipse') {
      const rx = attr(tag, 'rx') ?? 0;
      const ry = attr(tag, 'ry') ?? 0;
      if (rx > 0 && ry > 0)
        polylines.push(ellipse(attr(tag, 'cx') ?? 0, attr(tag, 'cy') ?? 0, rx, ry));
    }
    while (layers.length < polylines.length) layers.push(polylines.length > before ? layer : null);
  }
  if (polylines.length === 0) throw new Error('SVG contains no supported geometry');
  // Flip Y (SVG Y points down).
  const flipped = polylines.map((pl) => pl.map(([x, y]) => [x, -y] as Point2));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pl of flipped) {
    for (const [x, y] of pl) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return { polylines: flipped, layers, minX, minY, maxX, maxY };
}
