import { z } from 'zod';

/**
 * Probe profiles (ADR-0010). Physical geometry is used to draw the probe and to compute simulated
 * contact; the calibrated effective offsets are what the probing engine uses to set work offsets.
 * The two are never added together.
 *
 * Effective offset convention: the signed distance from the probe's contact face to the work
 * origin it establishes, along the probed axis, for a zero-diameter tool tip. The engine adds the
 * tool radius for X/Y itself; a profile never contains it.
 */
const positive = z.number().positive();
const nonNegative = z.number().nonnegative();

export const PROBE_TYPES = ['z-round', 'z-rect', 'xyz-corner'] as const;
export const ProbeTypeSchema = z.enum(PROBE_TYPES);
export type ProbeType = z.infer<typeof ProbeTypeSchema>;

export const ProbeAxisSchema = z.enum(['X', 'Y', 'Z']);
export type ProbeAxis = z.infer<typeof ProbeAxisSchema>;

export const PROBE_CORNERS = ['front-left', 'front-right', 'back-left', 'back-right'] as const;

export const ProbeProfileSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    name: z.string().trim().min(1).max(80),
    type: ProbeTypeSchema,
    /** Physical dimensions (mm). */
    geometry: z.object({
      /** Round Z plates. */
      diameterMm: positive.max(500).optional(),
      /** Size along X (rectangular and corner plates). */
      widthMm: positive.max(500).optional(),
      /** Size along Y (rectangular and corner plates). */
      lengthMm: positive.max(500).optional(),
      /** Total height of the probe body. */
      heightMm: positive.max(100),
      /** Corner plates: depth of the milled step; the body on the stock is height − recess. */
      recessDepthMm: nonNegative.max(100).default(0),
      /** Corner plates: lip width at the X and Y sides and how far the lips reach below the top. */
      overhangMm: z
        .object({ x: nonNegative.max(100), y: nonNegative.max(100), z: nonNegative.max(100) })
        .default({ x: 0, y: 0, z: 0 }),
    }),
    /** Calibrated effective contact offsets (mm), see the convention above. */
    offsets: z.object({
      xMm: z.number().min(-100).max(100),
      yMm: z.number().min(-100).max(100),
      zMm: z.number().min(-100).max(100),
    }),
    probing: z.object({
      feedRateMmPerMin: positive.max(1000),
      maxDistanceMm: positive.max(100),
      retractMm: positive.max(50),
    }),
    /** Axes this probe can reference. */
    axes: z.array(ProbeAxisSchema).min(1).max(3),
    /** GRBL `$6`: inverted probe input for normally-closed probes. */
    contact: z.enum(['normally-open', 'normally-closed']),
    /**
     * Where the probe sits (3D view and simulated contact). `under-tool`: a loose plate the
     * operator puts under the tool before probing Z.
     */
    placement: z
      .object({
        mode: z.enum(['under-tool', 'stock-top', 'stock-corner', 'bed-fixed']),
        corner: z.enum(PROBE_CORNERS).default('front-left'),
        /** stock-top / bed-fixed: centre position (work X/Y on the stock, machine X/Y on the bed). */
        xMm: z.number().default(0),
        yMm: z.number().default(0),
        rotationDeg: z.number().min(-180).max(180).default(0),
      })
      .default({ mode: 'under-tool', corner: 'front-left', xMm: 0, yMm: 0, rotationDeg: 0 }),
    notes: z.string().max(500).nullable().optional(),
  })
  .superRefine((p, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (p.type === 'z-round' && !p.geometry.diameterMm) {
      issue(['geometry', 'diameterMm'], 'A round plate needs its diameter');
    }
    if (p.type !== 'z-round' && (!p.geometry.widthMm || !p.geometry.lengthMm)) {
      issue(['geometry'], 'Width and length are required for rectangular and corner plates');
    }
    if (p.type !== 'xyz-corner' && p.axes.some((a) => a !== 'Z')) {
      issue(['axes'], 'Z plates can only probe Z');
    }
    if (new Set(p.axes).size !== p.axes.length) issue(['axes'], 'Axes must be unique');
    if (p.type === 'xyz-corner' && p.geometry.recessDepthMm >= p.geometry.heightMm) {
      issue(['geometry', 'recessDepthMm'], 'The recess must be shallower than the plate');
    }
  });
export type ProbeProfile = z.infer<typeof ProbeProfileSchema>;
export type ProbeProfileInput = z.input<typeof ProbeProfileSchema>;

/** Presets: ordinary profiles the operator can edit, duplicate or delete. */
export const PROBE_PRESETS: readonly ProbeProfileInput[] = [
  {
    id: 'generic-z-plate',
    name: 'Generic Z touch plate',
    type: 'z-rect',
    geometry: { widthMm: 50, lengthMm: 50, heightMm: 10 },
    offsets: { xMm: 0, yMm: 0, zMm: 10 },
    probing: { feedRateMmPerMin: 50, maxDistanceMm: 20, retractMm: 2 },
    axes: ['Z'],
    contact: 'normally-open',
    placement: { mode: 'under-tool' },
    notes: 'Measure the plate with calipers and set the Z offset to its thickness.',
  },
  {
    id: 'ottertools-xyz-90',
    name: 'Ottertools XYZ 90 × 90 × 8 mm',
    type: 'xyz-corner',
    geometry: {
      widthMm: 90,
      lengthMm: 90,
      heightMm: 8,
      recessDepthMm: 5,
      overhangMm: { x: 10, y: 10, z: 5 },
    },
    // Measured by the operator: the plate top is 3 mm above the stock, the lips are 10 mm.
    offsets: { xMm: 10, yMm: 10, zMm: 3 },
    probing: { feedRateMmPerMin: 50, maxDistanceMm: 15, retractMm: 2 },
    axes: ['X', 'Y', 'Z'],
    contact: 'normally-open',
    placement: { mode: 'stock-corner', corner: 'front-left' },
    notes:
      '90 × 90 × 8 mm plate with 10 mm lips over two stock edges; its top is 3 mm above the stock. Calibrate the offsets with your plate.',
  },
];

/** Defaults derived from physical geometry, used until the operator calibrates offsets. */
export function derivedProbeOffsets(p: Pick<ProbeProfile, 'type' | 'geometry'>) {
  if (p.type === 'xyz-corner') {
    return {
      xMm: p.geometry.overhangMm.x,
      yMm: p.geometry.overhangMm.y,
      zMm: p.geometry.heightMm - p.geometry.recessDepthMm,
    };
  }
  return { xMm: 0, yMm: 0, zMm: p.geometry.heightMm };
}

/** Stock box in the frame the probe is laid out in (origin = front-left bottom corner). */
export interface ProbeStockBox {
  origin: { x: number; y: number; z: number };
  size: { x: number; y: number; z: number };
}

/**
 * Where a probe physically is and what it looks like, from its profile: the simulator's contact
 * geometry and the 3D view use this one layout, so what is drawn is what the twin touches.
 */
export interface ProbeLayout {
  /** Height of the top contact face above the surface the probe rests on. */
  thicknessMm: number;
  /** Total body height; corner plate lips reach `heightMm − thicknessMm` below that surface. */
  heightMm: number;
  footprint:
    { kind: 'circle'; radiusMm: number } | { kind: 'rect'; widthMm: number; lengthMm: number };
  placement:
    | { mode: 'under-tool' }
    | { mode: 'fixed'; x: number; y: number; rotationDeg: number; base: 'stock' | 'table' };
}

/**
 * Lays a probe out in the stock's frame. A corner plate rests with its lips on two stock edges,
 * so its footprint reaches the lip width beyond them. `bed-fixed` positions are machine X/Y.
 */
export function probeLayout(probe: ProbeProfile, stock: ProbeStockBox): ProbeLayout {
  const g = probe.geometry;
  const thicknessMm = probe.type === 'xyz-corner' ? g.heightMm - g.recessDepthMm : g.heightMm;
  const footprint: ProbeLayout['footprint'] =
    probe.type === 'z-round'
      ? { kind: 'circle', radiusMm: (g.diameterMm ?? 0) / 2 }
      : { kind: 'rect', widthMm: g.widthMm ?? 0, lengthMm: g.lengthMm ?? 0 };
  const place = probe.placement;
  const o = stock.origin;
  const base = { thicknessMm, heightMm: g.heightMm, footprint };
  if (place.mode === 'under-tool') return { ...base, placement: { mode: 'under-tool' } };
  if (place.mode === 'bed-fixed' || place.mode === 'stock-top') {
    const onStock = place.mode === 'stock-top';
    return {
      ...base,
      placement: {
        mode: 'fixed',
        x: (onStock ? o.x : 0) + place.xMm,
        y: (onStock ? o.y : 0) + place.yMm,
        rotationDeg: place.rotationDeg,
        base: onStock ? 'stock' : 'table',
      },
    };
  }
  const w = g.widthMm ?? 0;
  const l = g.lengthMm ?? 0;
  const right = place.corner.endsWith('right');
  const back = place.corner.startsWith('back');
  return {
    ...base,
    placement: {
      mode: 'fixed',
      x: right ? o.x + stock.size.x + g.overhangMm.x - w / 2 : o.x - g.overhangMm.x + w / 2,
      y: back ? o.y + stock.size.y + g.overhangMm.y - l / 2 : o.y - g.overhangMm.y + l / 2,
      rotationDeg: 0,
      base: 'stock',
    },
  };
}
