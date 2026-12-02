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
      recessDepthMm: 3,
      overhangMm: { x: 10, y: 10, z: 3 },
    },
    // Manufacturer drawing: 8 mm plate, 3 mm step, 10 mm lips → Z 5 mm, X/Y 10 mm.
    offsets: { xMm: 10, yMm: 10, zMm: 5 },
    probing: { feedRateMmPerMin: 50, maxDistanceMm: 15, retractMm: 2 },
    axes: ['X', 'Y', 'Z'],
    contact: 'normally-open',
    placement: { mode: 'stock-corner', corner: 'front-left' },
    notes:
      'From the manufacturer drawing (90 × 90 × 8 mm, 3 mm step, 10 mm lips over two stock edges). Calibrate the offsets with your plate.',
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
