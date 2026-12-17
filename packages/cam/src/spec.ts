import { z } from 'zod';
import { POCKET_STRATEGIES, TEXT_ALIGNS } from './artwork.ts';
import { FONT_IDS } from './stroke-font.ts';

/**
 * Structured machining specification. This is what the AI assistant (or the UI) produces; CAM turns
 * it into G-code deterministically. All lengths in mm, feeds in mm/min.
 *
 * Work origin convention: X0 Y0 at the stock's front-left corner, Z0 on the stock top surface,
 * X to the right, Y to the back, negative Z into the material.
 */
const mm = z.number().finite();
const positiveMm = mm.positive();

const PointSchema = z.object({ xMm: mm, yMm: mm });

const RectSchema = z.object({
  kind: z.literal('rect'),
  /** Front-left corner. */
  xMm: mm,
  yMm: mm,
  widthMm: positiveMm,
  heightMm: positiveMm,
});
const CircleSchema = z.object({
  kind: z.literal('circle'),
  cxMm: mm,
  cyMm: mm,
  radiusMm: positiveMm,
});

export const ShapeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('line'), from: PointSchema, to: PointSchema }),
  RectSchema,
  CircleSchema,
  z.object({
    kind: z.literal('polyline'),
    points: z.array(PointSchema).min(2).max(10_000),
    closed: z.boolean().default(false),
  }),
]);
export type Shape = z.infer<typeof ShapeSchema>;

const PlacementSchema = z.discriminatedUnion('anchor', [
  /** Centred on the stock. */
  z.object({ anchor: z.literal('center') }),
  /** Centre of the content at a work-coordinate point. */
  z.object({ anchor: z.literal('point'), xMm: mm, yMm: mm }),
]);

/**
 * Cutting mode of an artwork shape: engraving (outline, pocket, vcarve), skip, or cutting through
 * the stock (part: outside + holes milled out, part-open: holes only along their edge, cutout).
 */
export const RegionModeSchema = z.enum([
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
]);

/**
 * An added shape of an artwork: the index of a drawing shape to copy, or a closed contour drawn
 * on the CAM page (3 to 2000 points in drawing mm, without the closing point).
 */
export const AddedShapeSchema = z.union([
  z.number().int().min(0),
  z.object({
    points: z
      .array(z.tuple([mm, mm]))
      .min(3)
      .max(2000),
    layer: z.string().max(100).nullable().optional(),
  }),
  z
    .object({ shape: z.number().int().min(0), loop: z.number().int().min(0) })
    .describe(
      'One contour of a drawing shape as an object of its own (Estlcam works per contour): loop 0 is the outer outline, 1 and up are its holes in the order get_artwork lists them.',
    ),
]);

export const OperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('engrave-text'),
    text: z.string().trim().min(1).max(40),
    depthMm: positiveMm,
    /** Cap height. Omit to fit the stock automatically. */
    heightMm: positiveMm.optional(),
    letterSpacing: z.number().min(0).max(2).optional(),
    /** Engraving font (FONT_IDS); default the stroke font. */
    font: z.enum(FONT_IDS).optional(),
    /** Slanted by 12° (Estlcam: kursiv). */
    italic: z.boolean().optional(),
    placement: PlacementSchema.default({ anchor: 'center' }),
  }),
  z.object({
    type: z.literal('contour'),
    shape: ShapeSchema,
    depthMm: positiveMm,
    /** `on` follows the line; `inside`/`outside` offset closed rect/circle shapes by the tool radius. */
    side: z.enum(['on', 'inside', 'outside']).default('on'),
  }),
  z.object({
    type: z.literal('pocket'),
    shape: z.discriminatedUnion('kind', [RectSchema, CircleSchema]),
    depthMm: positiveMm,
    stepoverPercent: z.number().min(1).max(95).default(40),
  }),
  z.object({
    /** Drilled holes: the tool goes down at each point, in pecks, and retracts between them. */
    type: z.literal('drill'),
    points: z.array(PointSchema).min(1).max(500),
    depthMm: positiveMm,
    /** Depth of one peck. Omit to use the depth per pass of the job. */
    peckMm: positiveMm.optional(),
  }),
  z.object({
    type: z.literal('engrave-svg'),
    svg: z.string().min(10).max(500_000),
    /** Target width of the drawing; height scales proportionally. */
    widthMm: positiveMm,
    depthMm: positiveMm,
    placement: PlacementSchema.default({ anchor: 'center' }),
  }),
  z.object({
    /** A drawing split into shapes, each cut as outline, pocket, V-carve or skipped. */
    type: z.literal('engrave-artwork'),
    svg: z.string().min(10).max(2_000_000),
    widthMm: positiveMm,
    /** Outline and pocket depth; maximum depth for V-carving. */
    depthMm: positiveMm,
    /** Mode per shape (index in reading order); missing entries use `defaultMode`. */
    regionModes: z.array(RegionModeSchema).max(2000).default([]),
    defaultMode: RegionModeSchema.default('outline'),
    /** Shape indexes in the order their parts and cut-outs are cut; others follow by index. */
    partOrder: z.array(z.number().int().min(0)).max(2000).default([]),
    /**
     * Added shapes: a source shape index (a copy) or a drawn contour; the k-th gets index
     * shapes + k (CAM-09).
     */
    copies: z.array(AddedShapeSchema).max(100).default([]),
    /**
     * Open lines drawn by hand (Estlcam: manual engraving with the checkmark), engraved along the
     * line. They come after the drawing's own lines and before the text lines.
     */
    drawnLines: z
      .array(
        z
          .array(z.tuple([mm, mm]))
          .min(2)
          .max(2000),
      )
      .max(100)
      .default([]),
    /** Text in the stroke font, added as open lines after the drawing's own (Estlcam: Text). */
    texts: z
      .array(
        z.object({
          text: z.string().min(1).max(200),
          heightMm: z.number().min(1).max(500),
          xMm: z.number().min(-5000).max(5000).optional(),
          yMm: z.number().min(-5000).max(5000).optional(),
          angleDeg: z.number().min(-360).max(360).optional(),
          line: z.number().int().min(0).optional(),
          offsetMm: z.number().min(-500).max(500).optional(),
          font: z.enum(FONT_IDS).optional(),
          italic: z.boolean().optional(),
          align: z.enum(TEXT_ALIGNS).optional(),
          reverse: z.boolean().optional(),
        }),
      )
      .max(50)
      .default([]),
    /** Move and rotation per shape index, about the shape's own centre (CAM-09). */
    layout: z
      .record(
        z.string(),
        z.object({
          dxMm: z.number().min(-1000).max(1000),
          dyMm: z.number().min(-1000).max(1000),
          rotateDeg: z.number().min(-360).max(360),
          mirror: z.boolean().optional(),
          scale: z.number().min(0.01).max(100).optional(),
        }),
      )
      .default({}),
    /** Start of the contours of a shape, by shape index: one point in drawing coordinates. */
    startPoints: z
      .record(z.string(), z.array(z.tuple([z.number(), z.number()])).max(1))
      .default({}),
    /**
     * Lead-in point per shape index (Estlcam "Anfahrpunkt"): the tool goes down there and cuts
     * straight to the start of the contour. One point in drawing coordinates.
     */
    leadPoints: z.record(z.string(), z.array(z.tuple([z.number(), z.number()])).max(1)).default({}),
    /** Tab centres placed by hand, by shape index: points in drawing coordinates (mm, Y up). */
    tabPoints: z.record(z.string(), z.array(z.tuple([z.number(), z.number()])).max(50)).default({}),
    /** Start point of an open line by line index (Estlcam Startpunkt): the end it starts from. */
    lineStarts: z.record(z.string(), z.tuple([z.number(), z.number()])).default({}),
    /** Corner overcuts (Estlcam Freifräsen), by shape index: inside corners in drawing coordinates. */
    cornerOvercuts: z
      .record(z.string(), z.array(z.tuple([z.number(), z.number()])).max(200))
      .default({}),
    stepoverPercent: z.number().min(1).max(95).default(40),
    /** Tabs on part and cut-out contours (cutting through needs a spoilboard on the stock). */
    tabs: z
      .object({
        count: z.number().int().min(0).max(20).default(3),
        widthMm: positiveMm.max(50).default(6),
        heightMm: positiveMm.max(50).default(3),
        /** Rounded tabs (Estlcam): the tool rises and falls along a cosine over the tab. */
        round: z.boolean().default(false),
      })
      .default({ count: 3, widthMm: 6, heightMm: 3, round: false }),
    /**
     * Depth per shape index (engraving modes; V-carve: the depth cap), for objects that do not use
     * `depthMm`. A copy without one uses its source shape's.
     */
    regionDepthMm: z.record(z.string(), positiveMm.max(50)).default({}),
    /** Tab settings per shape index (through modes); missing fields come from `tabs`. */
    regionTabs: z
      .record(
        z.string(),
        z.object({
          count: z.number().int().min(0).max(20).optional(),
          widthMm: positiveMm.max(50).optional(),
          heightMm: positiveMm.max(50).optional(),
          round: z.boolean().optional(),
          inverted: z.boolean().optional(),
        }),
      )
      .default({}),
    /**
     * Finishing allowance (Estlcam "Schlichten"): walls of parts, cut-outs, holes and pockets are
     * roughed this far from the line, then cut to size in one pass at full depth. 0 = off.
     */
    finishMm: z.number().min(-3).max(3).default(0),
    /** Finishing allowance per shape index; missing ones use `finishMm`. */
    regionFinishMm: z.record(z.string(), z.number().min(-3).max(3)).default({}),
    /** Start depth per shape index (Estlcam "Starttiefe"), mm below the stock top. */
    regionStartDepthMm: z.record(z.string(), z.number().min(-20).max(50)).default({}),
    /**
     * Machining order per object (Estlcam "Nr."), keyed `s<shape>` or `l<line>`: positive numbers
     * are cut first from the smallest up, then the objects without one, then the negative ones from
     * the most negative up. Equal numbers leave the order between them to the CAM.
     */
    objectOrder: z
      .record(z.string().regex(/^[sl]\d+$/), z.number().int().min(-9999).max(9999))
      .default({}),
    /** Pocketing strategy per shape index (Estlcam's list). */
    regionPocketing: z.record(z.string(), z.enum(POCKET_STRATEGIES)).default({}),
    /** Thread variant per shape index (Estlcam's four thread buttons). */
    regionThread: z
      .record(z.string(), z.enum(['inside-right', 'inside-left', 'outside-right', 'outside-left']))
      .default({}),
    /** Chamfer width per shape index (Estlcam Fase), cut with a V-bit. */
    regionChamferMm: z.record(z.string(), z.number().positive().max(20)).default({}),
    /** Shapes this job only chamfers; their cut belongs to the job of another tool. */
    chamferOnly: z.array(z.number().int().min(0)).max(2000).default([]),
    /** Shapes roughed here and finished by another tool. */
    finishElsewhere: z.array(z.number().int().min(0)).max(2000).default([]),
    /** Pocketing tool diameter per shape index: this job cuts only what that tool left. */
    restAfterMm: z.record(z.string(), z.number().positive().max(100)).default({}),
    /** Pockets this job clears as their pocketing tool. */
    pocketOnly: z.array(z.number().int().min(0)).max(2000).default([]),
    /** Shapes this job only finishes. */
    finishOnly: z.array(z.number().int().min(0)).max(2000).default([]),
    /** Engraving side per shape index (Estlcam Gravur rechts, links); missing = on the line. */
    regionSide: z.record(z.string(), z.enum(['left', 'right'])).default({}),
    /** Engraving side per open line (by index); missing = on the line. */
    lineSides: z.record(z.string(), z.enum(['left', 'right'])).default({}),
    /** Shapes cut along their outer outline only (their holes are left alone). */
    outerOnly: z.array(z.number().int().min(0)).max(2000).default([]),
    /** Open lines of the drawing (by index) that are not engraved. */
    skipLines: z.array(z.number().int().min(0)).max(5000).default([]),
    /** Own depth per open line (by index, Estlcam "Frästiefe" of a line); missing ones use `depthMm`. */
    lineDepthMm: z.record(z.string(), z.number().positive().max(50)).default({}),
    /**
     * Spacing of the passes that clear the flat floor of a V-carve below its depth cap (Estlcam
     * "Räumzustellung" of a V-bit). Omitted: chosen by the CAM for a fine floor.
     */
    vcarveFloorStepMm: z.number().positive().max(50).optional(),
    /** How far parts are cut into the spoilboard (capped by its cut-through allowance). */
    overcutMm: z.number().min(0).max(3).default(0.5),
    placement: PlacementSchema.default({ anchor: 'center' }),
    /**
     * X0 Y0 lies on the drawing (Estlcam "Nullpunkt"), not at the stock corner: where the stock
     * lies relative to X0 Y0 is unknown, so its outline is not checked (its thickness still is).
     */
    zeroOnDrawing: z.boolean().default(false),
    /**
     * With the zero on the drawing: the workpiece's front-left corner in work coordinates, when
     * known (the drawing places the workpiece). Then its outline is checked there.
     */
    stockCornerMm: z.tuple([mm, mm]).optional(),
  }),
]);
export type Operation = z.infer<typeof OperationSchema>;

export const MachiningSpecSchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(100),
  stock: z.object({
    widthMm: positiveMm,
    depthMm: positiveMm,
    thicknessMm: positiveMm,
    material: z.string().max(50).default('wood'),
    /** Spoilboard under the stock: parts may be cut this far below the stock bottom. */
    spoilboard: z
      .object({ thicknessMm: positiveMm, cutThroughAllowanceMm: z.number().min(0) })
      .nullable()
      .optional(),
  }),
  workOrigin: z.literal('stock-front-left-top').default('stock-front-left-top'),
  /**
   * Angle correction (Estlcam "Winkelkorrektur"): the whole program turns about X0 Y0 by this
   * angle, counter-clockwise positive, for a workpiece that lies askew on the table. The stock
   * checks run before the turn, in the workpiece's own coordinates.
   */
  rotationDeg: z.number().min(-45).max(45).default(0),
  /** The point the angle correction turns about, in work coordinates (mm); X0 Y0 by default. */
  rotationCenterMm: z.tuple([z.number(), z.number()]).default([0, 0]),
  /**
   * One tile of a job larger than the machine (B-36): only the objects whose cut lies within
   * X fromMm..toMm (work coordinates of the whole board), moved by -shiftMm. Between tiles the
   * operator moves the board by the pitch and sets the zero again.
   */
  tile: z
    .object({
      index: z.number().int().min(0),
      count: z.number().int().min(1),
      fromMm: z.number(),
      toMm: z.number(),
      shiftMm: z.number(),
    })
    .nullable()
    .optional(),
  tool: z.object({
    id: z.string().optional(),
    name: z.string().optional(),
    type: z
      .enum(['flat-end-mill', 'ball-end-mill', 'v-bit', 'thread-mill'])
      .default('flat-end-mill'),
    /** For v-bits: the largest cutting diameter. */
    diameterMm: positiveMm.max(50),
    /** V-bit included angle (degrees). */
    angleDeg: z.number().min(10).max(170).optional(),
    /** V-bit flat tip diameter, 0 = sharp. */
    tipDiameterMm: z.number().min(0).max(10).optional(),
    /** Thread mill: thread pitch and major diameter of the inside thread. */
    pitchMm: z.number().min(0.2).max(10).optional(),
    threadDiameterMm: z.number().positive().max(100).optional(),
  }),
  cutting: z.object({
    feedRateMmPerMin: positiveMm.max(20_000),
    plungeRateMmPerMin: positiveMm.max(5_000),
    depthPerPassMm: positiveMm.max(50),
    safeZMm: positiveMm.max(50),
    /** Only for machines whose spindle GRBL controls; omit for manual spindles. */
    spindleRpm: z.number().positive().optional(),
    /**
     * Cut direction of closed contours that have an inside or outside (parts, cut-outs, holes,
     * inside and outside contours), for a spindle that turns clockwise. `as-drawn` keeps the
     * direction of the geometry. Climb: outside contours run counter-clockwise, inside contours
     * clockwise. Conventional is the reverse.
     */
    direction: z.enum(['as-drawn', 'climb', 'conventional']).default('as-drawn'),
    /**
     * Length along a closed contour over which the tool ramps down to the next depth instead of
     * plunging straight. 0 plunges straight. Pockets and holes enter on the ramp round their innermost ring; a ramp never runs over a tab. Open paths and drilling plunge.
     */
    rampMm: z.number().min(0).max(100).default(0),
    /**
     * Plunge angle of the ramp (Estlcam "Eintauchwinkel"): the ramp is as long as the depth step
     * over the tangent of this angle, at most one lap of the contour. Replaces `rampMm` when above
     * 0.
     */
    rampAngleDeg: z.number().min(0).max(90).default(0),
    /** Straight approach on the waste side before cutting a closed contour; 0 plunges on the line. */
    leadInMm: z.number().min(0).max(50).default(0),
    /** Full circles (contours of circles) as one G2 or G3 arc instead of short lines. */
    arcs: z.boolean().default(false),
    /**
     * Rings of one hole are joined at depth instead of lifting to the safe height between them.
     * Turn off to lift every time (the removed material is the same).
     */
    linkRings: z.boolean().default(true),
  }),
  operations: z.array(OperationSchema).min(1).max(20),
});
export type MachiningSpec = z.infer<typeof MachiningSpecSchema>;
export type MachiningSpecInput = z.input<typeof MachiningSpecSchema>;
