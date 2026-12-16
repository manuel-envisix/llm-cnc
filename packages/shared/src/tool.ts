import { z } from 'zod';

/**
 * Tools and their cutting data. A tool has default values. Per material it can override any of
 * them; a value left empty there falls back to the tool default. A job can override them again
 * (artwork panel). `cuttingData` resolves the values that apply.
 */
export const DEFAULT_STEPOVER_PERCENT = 40;

const rate = z.number().positive().max(20_000);

/** Values for one material; every field is optional and overrides the tool default. */
export const MaterialSettingSchema = z.object({
  material: z.string().trim().min(1).max(50),
  feedRateMmPerMin: rate.nullable().optional(),
  plungeRateMmPerMin: rate.nullable().optional(),
  depthPerPassMm: z.number().positive().max(50).nullable().optional(),
  stepoverPercent: z.number().min(1).max(95).nullable().optional(),
  /** Recommended spindle speed (note only: the spindle is switched by hand). */
  spindleRpm: z.number().positive().max(100_000).nullable().optional(),
  notes: z.string().max(300).nullable().optional(),
});
export type MaterialSetting = z.infer<typeof MaterialSettingSchema>;

export const ToolSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    name: z.string().trim().min(1).max(80),
    type: z.enum(['flat-end-mill', 'ball-end-mill', 'v-bit', 'thread-mill']),
    diameterMm: z.number().positive().max(50),
    flutes: z.number().int().positive().max(12).nullable().optional(),
    feedRateMmPerMin: rate.nullable().optional(),
    plungeRateMmPerMin: rate.nullable().optional(),
    depthPerPassMm: z.number().positive().max(50).nullable().optional(),
    stepoverPercent: z.number().min(1).max(95).nullable().optional(),
    spindleRpm: z.number().positive().max(100_000).nullable().optional(),
    /** V-bit: included angle in degrees (adjustable bits: set it to the current setting). */
    angleDeg: z.number().min(10).max(170).nullable().optional(),
    /** V-bit: flat tip diameter, 0 for a sharp tip. */
    tipDiameterMm: z.number().min(0).max(10).nullable().optional(),
    /** Thread mill (Estlcam Gewindefräser): the thread pitch, one entry per thread size. */
    pitchMm: z.number().min(0.2).max(10).nullable().optional(),
    /** Thread mill: major diameter of the inside thread (M6: 6). */
    threadDiameterMm: z.number().positive().max(100).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
    /** Cutting data per material (overrides the defaults above). */
    materials: z.array(MaterialSettingSchema).max(50).nullable().optional(),
  })
  .refine((t) => t.type !== 'v-bit' || typeof t.angleDeg === 'number', {
    message: 'A V-bit needs its angle (angleDeg)',
    path: ['angleDeg'],
  })
  .refine(
    (t) =>
      t.type !== 'thread-mill' ||
      (typeof t.pitchMm === 'number' &&
        typeof t.threadDiameterMm === 'number' &&
        t.threadDiameterMm > t.diameterMm),
    {
      message: 'A thread mill needs its pitch and a thread diameter above the tool diameter',
      path: ['threadDiameterMm'],
    },
  )
  .refine(
    (t) => {
      const names = (t.materials ?? []).map((m) => normalizeMaterial(m.material));
      return new Set(names).size === names.length;
    },
    { message: 'Each material appears once per tool', path: ['materials'] },
  );
export type ToolInput = z.infer<typeof ToolSchema>;

/** Material names match case- and space-insensitively ("mdf" = "MDF "). */
export function normalizeMaterial(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

type Source = 'tool' | 'material' | 'job' | 'default';

/** The values that apply, with where each one comes from. */
export interface CuttingData {
  feedRateMmPerMin: number | null;
  plungeRateMmPerMin: number | null;
  depthPerPassMm: number | null;
  stepoverPercent: number;
  spindleRpm: number | null;
  /** The material row that applied, or null when the tool defaults apply. */
  material: string | null;
  source: {
    feedRateMmPerMin: Source;
    plungeRateMmPerMin: Source;
    depthPerPassMm: Source;
    stepoverPercent: Source;
    spindleRpm: Source;
  };
}

interface ToolValues {
  diameterMm?: number | null | undefined;
  feedRateMmPerMin?: number | null | undefined;
  plungeRateMmPerMin?: number | null | undefined;
  depthPerPassMm?: number | null | undefined;
  stepoverPercent?: number | null | undefined;
  spindleRpm?: number | null | undefined;
  materials?: readonly MaterialSetting[] | null | undefined;
}

/**
 * Tool default → the row for `material` → the job's overrides. A value missing at one level
 * falls back to the level before it.
 */
export function cuttingData(
  tool: ToolValues,
  material: string | null | undefined,
  job: {
    feedRateMmPerMin?: number | null | undefined;
    plungeRateMmPerMin?: number | null | undefined;
    depthPerPassMm?: number | null | undefined;
    stepoverPercent?: number | null | undefined;
  } = {},
): CuttingData {
  const row = material
    ? (tool.materials ?? []).find(
        (m) => normalizeMaterial(m.material) === normalizeMaterial(material),
      )
    : undefined;
  const pick = (
    key:
      | 'feedRateMmPerMin'
      | 'plungeRateMmPerMin'
      | 'depthPerPassMm'
      | 'stepoverPercent'
      | 'spindleRpm',
  ): [number | null, Source] => {
    const fromJob = key === 'spindleRpm' ? undefined : job[key];
    if (fromJob !== null && fromJob !== undefined) return [fromJob, 'job'];
    const fromRow = row?.[key];
    if (fromRow !== null && fromRow !== undefined) return [fromRow, 'material'];
    const fromTool = tool[key];
    if (fromTool !== null && fromTool !== undefined) return [fromTool, 'tool'];
    return [null, 'default'];
  };
  const [feed, feedSrc] = pick('feedRateMmPerMin');
  const [plunge, plungeSrc] = pick('plungeRateMmPerMin');
  const [dpp, dppSrc] = pick('depthPerPassMm');
  const [stepover, stepoverSrc] = pick('stepoverPercent');
  const [rpm, rpmSrc] = pick('spindleRpm');
  return {
    feedRateMmPerMin: feed,
    plungeRateMmPerMin: plunge,
    depthPerPassMm: dpp,
    stepoverPercent: stepover ?? DEFAULT_STEPOVER_PERCENT,
    spindleRpm: rpm,
    material: row?.material ?? null,
    source: {
      feedRateMmPerMin: feedSrc,
      plungeRateMmPerMin: plungeSrc,
      depthPerPassMm: dppSrc,
      stepoverPercent: stepover === null ? 'default' : stepoverSrc,
      spindleRpm: rpmSrc,
    },
  };
}

/**
 * A material in the library: its name and starting values relative to a tool's defaults (feed
 * factor, depth per pass as a share of the diameter, stepover, spindle note). "Add presets" in a
 * tool turns them into material rows; they are starting points, to test on scrap.
 */
export const MaterialSchema = z.object({
  name: z.string().trim().min(1).max(50),
  /** Feed and plunge feed as a factor of the tool's defaults. */
  feedFactor: z.number().min(0.05).max(3).default(1),
  /** Depth per pass as a share of the tool diameter. */
  depthPerPassOfDiameter: z.number().min(0.02).max(2).default(0.33),
  stepoverPercent: z.number().min(1).max(95).default(40),
  /** Recommended spindle speed (note only: the spindle is switched by hand). */
  spindleRpm: z.number().positive().max(100_000).nullable().default(null),
  notes: z.string().max(300).nullable().default(null),
});
export type Material = z.infer<typeof MaterialSchema>;
export type MaterialInput = z.input<typeof MaterialSchema>;

/** The library a new installation starts with; everything in it can be edited or deleted. */
export const DEFAULT_MATERIALS: Material[] = [
  {
    name: 'MDF',
    feedFactor: 1,
    depthPerPassOfDiameter: 0.5,
    stepoverPercent: 45,
    spindleRpm: 18_000,
    notes: null,
  },
  {
    name: 'Plywood',
    feedFactor: 1,
    depthPerPassOfDiameter: 0.33,
    stepoverPercent: 40,
    spindleRpm: 18_000,
    notes: null,
  },
  {
    name: 'Softwood',
    feedFactor: 1,
    depthPerPassOfDiameter: 0.33,
    stepoverPercent: 40,
    spindleRpm: 18_000,
    notes: null,
  },
  {
    name: 'Hardwood',
    feedFactor: 0.65,
    depthPerPassOfDiameter: 0.2,
    stepoverPercent: 35,
    spindleRpm: 16_000,
    notes: null,
  },
  {
    name: 'Acrylic',
    feedFactor: 0.75,
    depthPerPassOfDiameter: 0.2,
    stepoverPercent: 35,
    spindleRpm: 14_000,
    notes: 'Single-flute bits melt less; keep the feed up so the chips carry the heat away.',
  },
  {
    name: 'HDPE',
    feedFactor: 0.9,
    depthPerPassOfDiameter: 0.3,
    stepoverPercent: 40,
    spindleRpm: 14_000,
    notes: null,
  },
];

/**
 * Material rows for a tool from the material library (rounded; V-bits keep their depth per pass).
 */
export function presetMaterials(
  tool: {
    type: string;
    diameterMm: number;
    feedRateMmPerMin?: number | null | undefined;
    plungeRateMmPerMin?: number | null | undefined;
    depthPerPassMm?: number | null | undefined;
  },
  library: readonly Material[] = DEFAULT_MATERIALS,
): MaterialSetting[] {
  const round = (v: number, step: number) =>
    Math.max(step, Number((Math.round(v / step) * step).toFixed(3)));
  return library.map((p) => ({
    material: p.name,
    ...(tool.feedRateMmPerMin
      ? { feedRateMmPerMin: round(tool.feedRateMmPerMin * p.feedFactor, 10) }
      : {}),
    ...(tool.plungeRateMmPerMin
      ? { plungeRateMmPerMin: round(tool.plungeRateMmPerMin * p.feedFactor, 10) }
      : {}),
    depthPerPassMm:
      tool.type === 'v-bit'
        ? (tool.depthPerPassMm ?? 1)
        : Math.min(tool.diameterMm, round(tool.diameterMm * p.depthPerPassOfDiameter, 0.1)),
    stepoverPercent: p.stepoverPercent,
    ...(p.spindleRpm ? { spindleRpm: p.spindleRpm } : {}),
    ...(p.notes ? { notes: p.notes } : {}),
  }));
}

/** Depth per pass, as a share of the tool diameter, from which a pass counts as deep. */
export const DEEP_PASS_OF_DIAMETER = 0.5;

/**
 * Warning for a feed override above 100 % while the running job cuts deep passes (depth per
 * pass at least half the tool diameter). The load on the tool rises with the feed; V-bits are
 * left out, their depth follows the drawing. Null when there is nothing to warn about.
 */
export function feedOverrideWarning(
  percent: number,
  cut: { toolType: string; diameterMm: number; depthPerPassMm: number } | null,
): string | null {
  if (!cut || percent <= 100 || cut.toolType === 'v-bit') return null;
  if (cut.depthPerPassMm < DEEP_PASS_OF_DIAMETER * cut.diameterMm) return null;
  return `Feed ${percent} % on deep passes: ${cut.depthPerPassMm} mm per pass with a ${cut.diameterMm} mm tool. The load on the tool rises with the feed. Watch the cut and lower the feed if the tool chatters or the machine loses steps.`;
}
