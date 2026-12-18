import { randomUUID } from 'node:crypto';
import {
  planOutlineText,
  planQr,
  readQrGrid,
  type QrStyle,
  unsupportedOutlineCharacters,
  type OutlineFrame,
  type OutlineTextStyle,
  analyzeArtwork,
  artworkGeometry,
  artworkTabMarks,
  autoOvercutCorners,
  type PocketStrategy,
  type EngraveSide,
  CHAMFER_MODES,
  FINISH_MODES,
  type ThreadKind,
  autoTabPoints,
  addedRegion,
  toolpathContours,
  layoutGeometry,
  type AddedShape,
  type ArtworkText,
  textStrokes,
  unsupportedCharacters,
  FONT_NAMES,
  type ShapePlacement,
  isNeutralPlacement,
  type ArtworkAnalysis,
  type ArtworkGeometry,
  type ArtworkTool,
  type AutoTabSettings,
  type MachiningSpecInput,
  type RegionMode,
  type TabSettings,
  THROUGH_MODES,
} from '@envisix/cam';
import type { ToolRecord } from '@envisix/persistence';
import { decodeImage } from './image-decode.ts';
import { remapArtwork, type ReplaceReport } from './artwork-replace.ts';
import type { Workpiece } from './workspace.ts';

/** Own settings of one object (shape). */
export interface ShapeSettings {
  depthMm?: number;
  /** Own finishing allowance (Estlcam "Schlichten"); negative: that much more off every wall. */
  finishMm?: number;
  /** Where the cut starts below the stock top (Estlcam "Starttiefe"). */
  startDepthMm?: number;
  /** Machining order (Estlcam "Nr."): positive first, negative last; missing = automatic. */
  order?: number;
  /** Locked (Estlcam Sperren): pale, ignored by selection and edits, still cut. */
  locked?: boolean;
  /** Erased drawing (Estlcam Delete with the Drawing filter): not shown and not cut. */
  erased?: boolean;
  /** The operator's name of the object (Estlcam: the name box of the object panel). */
  name?: string;
  /** false: only the outer outline is cut; its holes are left alone. */
  holes?: boolean;
  /** Tool of this object (Estlcam: per object); missing = the drawing's tool. */
  toolId?: string;
  /** How a pocket is cleared (Estlcam "Ausräumstrategie"); missing = parallel. */
  pocketing?: PocketStrategy;
  /** Thread variant (Estlcam's four thread buttons); missing = inside right-hand. */
  thread?: ThreadKind;
  /** Engraving beside the contour (Estlcam Gravur rechts, links); missing = on it. */
  side?: EngraveSide;
  /** Chamfer width (Estlcam Fase), cut with `chamferToolId` in a job of its own. */
  chamferMm?: number;
  /** The V-bit that cuts the chamfer. */
  chamferToolId?: string;
  /** Tool of the finishing pass (Estlcam: Tool next to Schlichten); missing = the object's tool. */
  finishToolId?: string;
  /** Bigger tool that clears a pocket first (Estlcam Räumwerkzeug); the object tool does the rest. */
  pocketToolId?: string;
  tabs?: Partial<TabSettings>;
}

/** What update_artwork accepts per shape: null clears a value. */
export interface ShapeSettingsChange {
  depthMm?: number | null | undefined;
  finishMm?: number | null | undefined;
  startDepthMm?: number | null | undefined;
  order?: number | null | undefined;
  locked?: boolean | null | undefined;
  name?: string | null | undefined;
  holes?: boolean | null | undefined;
  toolId?: string | null | undefined;
  pocketing?: PocketStrategy | null | undefined;
  thread?: ThreadKind | null | undefined;
  side?: EngraveSide | 'centre' | null | undefined;
  chamferMm?: number | null | undefined;
  chamferToolId?: string | null | undefined;
  finishToolId?: string | null | undefined;
  pocketToolId?: string | null | undefined;
  tabs?:
    | {
        count?: number | undefined;
        widthMm?: number | undefined;
        heightMm?: number | undefined;
        round?: boolean | undefined;
      }
    | null
    | undefined;
}

/** A traced drawing waiting to become (or already backing) an engraving job. */
export interface StagedArtwork {
  id: string;
  name: string;
  /** Traced outlines in source pixels. */
  svg: string;
  aspect: number;
  /** Last use (ms). Drawings stay until the operator deletes them (B-33). */
  usedAt: number;
  /** Mode per shape; null until the operator or agent chooses (tool-dependent default). */
  modes: RegionMode[] | null;
  depthMm: number | null;
  widthMm: number | null;
  jobId: string | null;
  /** `dxf`: a vector drawing at its real size (default mode: cut the shapes out as parts). */
  source?: 'image' | 'dxf';
  /** DXF: the drawing's real width in mm (used unless a width is chosen). */
  nativeWidthMm?: number | null;
  /** Tabs on part and cut-out contours; null = defaults. */
  tabs?: TabSettings | null;
  /** How far parts are cut into the spoilboard (capped by its allowance); null = default. */
  overcutMm?: number | null;
  /** Finishing allowance of walls (Estlcam "Schlichten"); null or 0 = no finishing pass. */
  finishMm?: number | null;
  /** Cut direction of contours with a side (CAM-04); null = climb, as Estlcam always cuts. */
  direction?: 'as-drawn' | 'climb' | 'conventional' | null;
  /** Ramp length for plunging along closed contours (CAM-07); null = plunge straight. */
  rampMm?: number | null;
  /** Plunge angle of the ramp (Estlcam); above 0 it replaces `rampMm`. */
  rampAngleDeg?: number | null;
  /** Angle correction: the job turns about `rotationCenterMm` by this angle (counter-clockwise positive). */
  rotationDeg?: number | null;
  /** Pivot of the angle correction in work coordinates (mm); null = X0 Y0. */
  rotationCenterMm?: [number, number] | null;
  /** Circles and rounded corners as G2/G3 arcs (CAM-08); on unless set to false. */
  arcs?: boolean | null;
  /** Straight approach before a closed contour (mm); 0 or null plunges on the line. */
  leadInMm?: number | null;
  /** Start of the contours of a shape (shape index to one drawing point). */
  startPoints?: Record<string, [number, number][]> | null;
  /** Lead-in point of the contours of a shape (Estlcam "Anfahrpunkt"). */
  leadPoints?: Record<string, [number, number][]> | null;
  /** Cutting order of parts and cut-outs, as shape indexes (CAM-02). */
  partOrder?: number[] | null;
  /** Jobs per tool group when a drawing is cut as several jobs. */
  groupJobs?: Partial<Record<ToolGroup | `tool:${string}` | `tile:${string}`, string>> | null;
  /** Tabs placed by hand: shape index to drawing points (CAM-03). */
  tabPoints?: Record<string, [number, number][]> | null;
  /** Corner overcuts by hand: shape index to inside corners in drawing points (Estlcam Freifräsen). */
  cornerOvercuts?: Record<string, [number, number][]> | null;
  /** Groups of objects (Estlcam Gruppieren): a click on one selects them all. */
  groups?: number[][] | null;
  /** Copies of shapes (source indexes) and per shape placement (CAM-09). */
  copies?: AddedShape[] | null;
  /** Text in the stroke font, added as open lines after the drawing's own. */
  texts?: ArtworkText[] | null;
  /** Open lines drawn by hand on the CAM page, engraved along the line (B-34). */
  drawnLines?: [number, number][][] | null;
  layout?: Record<string, ShapePlacement> | null;
  /** Depth per pass for this job; null = the tool and material setting. */
  depthPerPassMm?: number | null;
  /** Cutting feed for this job; null = the tool and material setting. */
  feedRateMmPerMin?: number | null;
  /** Plunge feed for this job; null = the tool and material setting. */
  plungeRateMmPerMin?: number | null;
  /** Stepover of pockets in % of the tool diameter (Estlcam "Räumzustellung"); null = tool. */
  stepoverPercent?: number | null;
  /** Travel height above the stock top (Estlcam "Sicherheitshöhe"); null = machine profile. */
  safeZMm?: number | null;
  /** When the current run of the program (the jobs per tool in a row) began. */
  programStartedAt?: string | null;
  /**
   * Where the job's X0 Y0 lies (Estlcam "Nullpunkt"): 'stock' at the workpiece's front-left
   * corner, 'stock-centre' at its centre; the others put X0 Y0 on the drawing itself (its
   * front-left corner, its centre, or a clicked point).
   */
  origin?: ArtworkOrigin | null;
  /**
   * Front-left corner of the workpiece in drawing coordinates (Estlcam: the workpiece lies fixed
   * and the objects move on it). Null: centred on what is cut, until the first object is moved,
   * added or drawn; then it stays where it was.
   */
  stockAtMm?: [number, number] | null;
  /** The clicked zero point (drawing coordinates) for origin 'point'. */
  originPoint?: [number, number] | null;
  /**
   * Settings of single objects (shape index → own depth and tab settings), like the properties of
   * a CAM object. Missing values come from the job (depthMm, tabs); a copy without its own uses
   * its source shape's.
   */
  shapeSettings?: Record<string, ShapeSettings> | null;
  /**
   * Library tool the job is planned for (the Estlcam tool list); null = the installed tool. The
   * machine still refuses the job until this tool is installed (validation TOOL_MISMATCH).
   */
  toolId?: string | null;
  /** Open lines that are not engraved (by index); missing ones are engraved. */
  skipLines?: number[] | null;
  /** Own depth per open line (by index); missing ones use the job depth. */
  lineDepths?: Record<string, number> | null;
  /** Start point of an open line (by index): the end it is cut from (Estlcam Startpunkt). */
  lineStarts?: Record<string, [number, number]> | null;
  /** Engraving side of an open line (by index); missing = on the line. */
  lineSides?: Record<string, EngraveSide> | null;
  /** Machining order of an open line (by index, Estlcam "Nr."); missing = automatic. */
  lineOrders?: Record<string, number> | null;
  /** Locked open lines (by index, Estlcam Sperren). */
  lineLocks?: number[] | null;
  /** Erased open lines (by index) with the operation they had, for bringing them back. */
  erasedLines?: Record<string, 'outline' | 'skip'> | null;
}

export type ArtworkOrigin = 'stock' | 'stock-centre' | 'front-left' | 'centre' | 'point';

/**
 * Margins for placing the zero (Estlcam Nullpunkt → Margin): the distance between a workpiece
 * edge and the outermost toolpath edge, or with `centreLine` the toolpath centre line.
 */
export interface ZeroMargin {
  leftMm?: number | undefined;
  rightMm?: number | undefined;
  frontMm?: number | undefined;
  backMm?: number | undefined;
  centreLine?: boolean | undefined;
}

// No tabs until the operator places them, as in Estlcam (its tab length default is 3 mm).
export const DEFAULT_TABS: TabSettings = { count: 0, widthMm: 6, heightMm: 3 };
export const DEFAULT_OVERCUT_MM = 0.5;

export type ToolGroup = 'vcarve' | 'through';
const GROUP_LABEL: Record<ToolGroup, string> = { vcarve: 'V-carve', through: 'cut-out' };

export class ArtworkError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function artworkTool(tool: ToolRecord): ArtworkTool {
  return {
    type: tool.type as ArtworkTool['type'],
    diameterMm: tool.diameterMm,
    ...(tool.type === 'v-bit' && tool.angleDeg
      ? { angleDeg: tool.angleDeg, tipDiameterMm: tool.tipDiameterMm ?? 0 }
      : {}),
    ...(tool.type === 'thread-mill' && tool.pitchMm && tool.threadDiameterMm
      ? { pitchMm: tool.pitchMm, threadDiameterMm: tool.threadDiameterMm }
      : {}),
  };
}

const isVbit = (tool: ArtworkTool) => tool.type === 'v-bit' && Boolean(tool.angleDeg);
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Staged artworks (traced logos) and their per-shape cutting choices. Shared by the workspace and
 * the agent; the CAM turns an artwork into an `engrave-artwork` operation.
 */
/** Where staged artworks survive server restarts (the settings table). */
export interface ArtworkPersistence {
  load(): { items: StagedArtwork[]; currentId: string | null } | null;
  save(state: { items: StagedArtwork[]; currentId: string | null }): void;
}

export class ArtworkService {
  private readonly items = new Map<string, StagedArtwork>();
  private currentId: string | null = null;

  constructor(private readonly persistence?: ArtworkPersistence) {
    const saved = persistence?.load();
    for (const raw of saved?.items ?? []) {
      // Drawings saved before B-33 carry `expiresAt` (last use + 30 days) instead of `usedAt`.
      const old = raw as StagedArtwork & { expiresAt?: number };
      const usedAt =
        old.usedAt ?? (old.expiresAt ? old.expiresAt - 30 * 24 * 60 * 60_000 : Date.now());
      delete old.expiresAt;
      this.items.set(raw.id, { ...old, usedAt });
    }
    this.currentId = saved?.currentId ?? null;
  }

  /** Stores the artworks and choices (called after every change). */
  save(): void {
    this.persistence?.save({ items: [...this.items.values()], currentId: this.currentId });
  }
  private cache: {
    key: string;
    geometry: ArtworkGeometry;
    /** The shapes with all their holes, for the page (outline-only shapes keep theirs there). */
    placed: ArtworkGeometry;
    analysis: ArtworkAnalysis;
  } | null = null;
  /** The parsed drawing at its current size, before copies and placement. */
  private drawing: { key: string; geometry: ArtworkGeometry } | null = null;

  /** Open lines of the drawing itself, before any text (valid after analyze). */
  private drawingLines(item: StagedArtwork): number {
    return (this.drawing?.geometry.lines.length ?? 0) + (item.drawnLines?.length ?? 0);
  }

  /** The drawing's own lines and the lines drawn by hand, which text may follow. */
  private baseLines(item: StagedArtwork): [number, number][][] {
    return [...(this.drawing?.geometry.lines ?? []), ...(item.drawnLines ?? [])];
  }

  stage(
    name: string,
    outline: { svg: string; width: number; height: number },
    options: { source?: 'image' | 'dxf'; nativeWidthMm?: number } = {},
  ): StagedArtwork {
    const now = Date.now();
    const item: StagedArtwork = {
      id: randomUUID(),
      name,
      svg: outline.svg,
      aspect: outline.height > 0 ? outline.width / outline.height : 1,
      usedAt: now,
      modes: null,
      depthMm: null,
      widthMm: null,
      jobId: null,
      source: options.source ?? 'image',
      nativeWidthMm: options.nativeWidthMm ?? null,
      tabs: null,
      overcutMm: null,
    };
    if (item.source === 'dxf') {
      // As in Estlcam, open lines next to closed shapes are left out until the operator gives them
      // an operation (lineModes). A drawing of lines only keeps them.
      const geometry = artworkGeometry(item.svg, item.nativeWidthMm ?? 100);
      if (geometry.regions.length > 0 && geometry.lines.length > 0) {
        item.skipLines = geometry.lines.map((_, i) => i);
      }
    }
    this.items.set(item.id, item);
    this.currentId = item.id;
    this.save();
    return item;
  }

  /**
   * Replaces the drawing of an artwork and keeps its objects (Estlcam: update the drawing): shapes
   * and open lines in the same place keep their settings, see `remapArtwork`.
   */
  replace(
    id: string,
    outline: { svg: string; width: number; height: number },
    options: { source?: 'image' | 'dxf'; nativeWidthMm?: number; name?: string } = {},
  ): { item: StagedArtwork; report: ReplaceReport } {
    const item = this.get(id);
    const oldWidth = item.nativeWidthMm ?? item.widthMm ?? 100;
    const newWidth = options.nativeWidthMm ?? item.widthMm ?? 100;
    const report = remapArtwork(
      item,
      artworkGeometry(item.svg, oldWidth),
      artworkGeometry(outline.svg, newWidth),
    );
    item.svg = outline.svg;
    item.aspect = outline.height > 0 ? outline.width / outline.height : 1;
    if (options.source) item.source = options.source;
    if (options.nativeWidthMm !== undefined) item.nativeWidthMm = options.nativeWidthMm;
    if (options.name) item.name = options.name;
    this.cache = null;
    this.drawing = null;
    this.save();
    return { item, report };
  }

  /** The kept drawings, newest use first. */
  list() {
    return [...this.items.values()]
      .sort((a, b) => b.usedAt - a.usedAt)
      .map((i) => ({
        artworkId: i.id,
        name: i.name,
        source: i.source ?? 'image',
        jobId: i.jobId,
        current: i.id === this.currentId,
        usedAt: new Date(i.usedAt).toISOString(),
      }));
  }

  /** Deletes a drawing for good. A job made from it keeps its own G-code and context. */
  remove(id: string): void {
    if (!this.items.delete(id)) {
      throw new ArtworkError('ARTWORK_UNAVAILABLE', 'No drawing with this id.', 404);
    }
    if (this.currentId === id) {
      // The page opens the drawing used last instead.
      const next = [...this.items.values()].sort((a, b) => b.usedAt - a.usedAt)[0];
      this.currentId = next?.id ?? null;
    }
    this.cache = null;
    this.drawing = null;
    this.save();
  }

  get current(): string | null {
    return this.currentId && this.items.has(this.currentId) ? this.currentId : null;
  }

  get(id?: string): StagedArtwork {
    const item = this.items.get(id ?? this.currentId ?? '');
    if (!item) {
      throw new ArtworkError(
        'ARTWORK_UNAVAILABLE',
        'No artwork staged. Paste or attach the image in the chat again.',
        404,
      );
    }
    item.usedAt = Date.now();
    this.currentId = item.id;
    return item;
  }

  /** Largest width that fits the stock with a margin for the tool. */
  maxWidth(item: StagedArtwork, stock: Workpiece, tool: ArtworkTool): number {
    const margin = Math.max(5, tool.diameterMm);
    return Math.max(
      0,
      Math.min(stock.widthMm - 2 * margin, (stock.depthMm - 2 * margin) * item.aspect),
    );
  }

  width(item: StagedArtwork, stock: Workpiece, tool: ArtworkTool): number {
    return item.widthMm ?? item.nativeWidthMm ?? Math.floor(this.maxWidth(item, stock, tool));
  }

  defaultMode(tool: ArtworkTool, item?: StagedArtwork): RegionMode {
    // A DXF loads without operations, as in Estlcam: the operator gives each contour its own.
    if (item?.source === 'dxf') return 'skip';
    return isVbit(tool) ? 'vcarve' : 'outline';
  }

  tabs(item: StagedArtwork): TabSettings {
    return { ...DEFAULT_TABS, ...(item.tabs ?? {}) };
  }

  /** Own depths per shape index (for the CAM). */
  shapeDepths(item: StagedArtwork): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [k, v] of Object.entries(item.shapeSettings ?? {})) {
      if (typeof v.depthMm === 'number') out[Number(k)] = v.depthMm;
    }
    return out;
  }

  /** Own finishing allowances per shape index (for the CAM). */
  shapeFinish(item: StagedArtwork): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(item.shapeSettings ?? {})) {
      if (typeof v.finishMm === 'number') out[k] = v.finishMm;
    }
    return out;
  }

  /** Own start depths per shape index (for the CAM). */
  shapeThreads(item: StagedArtwork): Record<string, ThreadKind> {
    const out: Record<string, ThreadKind> = {};
    for (const [k, v] of Object.entries(item.shapeSettings ?? {})) {
      if (v.thread) out[k] = v.thread;
    }
    return out;
  }

  shapeSides(item: StagedArtwork): Record<string, EngraveSide> {
    const out: Record<string, EngraveSide> = {};
    for (const [k, v] of Object.entries(item.shapeSettings ?? {})) {
      if (v.side) out[k] = v.side;
    }
    return out;
  }

  shapePocketing(item: StagedArtwork): Record<string, PocketStrategy> {
    const out: Record<string, PocketStrategy> = {};
    for (const [k, v] of Object.entries(item.shapeSettings ?? {})) {
      if (v.pocketing) out[k] = v.pocketing;
    }
    return out;
  }

  /** Machining order numbers of objects (Estlcam "Nr."), keyed `s<shape>` and `l<line>`. */
  objectOrder(item: StagedArtwork): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(item.shapeSettings ?? {})) {
      if (typeof v.order === 'number' && v.order !== 0) out[`s${k}`] = v.order;
    }
    for (const [k, v] of Object.entries(item.lineOrders ?? {})) if (v) out[`l${k}`] = v;
    return out;
  }

  shapeStartDepths(item: StagedArtwork): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(item.shapeSettings ?? {})) {
      if (typeof v.startDepthMm === 'number' && v.startDepthMm !== 0) out[k] = v.startDepthMm;
    }
    return out;
  }

  /** Shapes cut along their outer outline only: their own setting, else their source's. */
  outerOnly(item: StagedArtwork, geometry: ArtworkGeometry): number[] {
    const off = (i: number | undefined) =>
      i !== undefined && item.shapeSettings?.[String(i)]?.holes === false;
    return geometry.regions
      .filter((r) => {
        const own = item.shapeSettings?.[String(r.index)]?.holes;
        return own === false || (own === undefined && off(r.copyOf));
      })
      .map((r) => r.index);
  }

  /** Own tab settings per shape index (for the CAM). */
  shapeTabs(item: StagedArtwork): Record<number, Partial<TabSettings>> {
    const out: Record<number, Partial<TabSettings>> = {};
    for (const [k, v] of Object.entries(item.shapeSettings ?? {})) {
      if (v.tabs && Object.keys(v.tabs).length > 0) out[Number(k)] = v.tabs;
    }
    return out;
  }

  /**
   * Engraving shapes that have no depth: neither their own (or their source's, for copies) nor
   * the job's. The job cannot be generated while any is left.
   */
  missingDepth(
    item: StagedArtwork,
    geometry: ArtworkGeometry,
    modes: readonly RegionMode[],
    jobDepth: number | null,
  ): number[] {
    if (jobDepth !== null) return [];
    const own = this.shapeDepths(item);
    return geometry.regions
      .filter((r) => {
        const m = modes[r.index]!;
        if (m === 'skip' || m === 'island' || THROUGH_MODES.includes(m)) return false;
        return (
          own[r.index] === undefined && (r.copyOf === undefined || own[r.copyOf] === undefined)
        );
      })
      .map((r) => r.index);
  }

  /** Only engraving modes need an engraving depth; parts go through the stock. */
  needsDepth(modes: readonly RegionMode[], engravedLines = 0): boolean {
    return (
      engravedLines > 0 ||
      modes.some((m) => m !== 'skip' && m !== 'island' && !THROUGH_MODES.includes(m))
    );
  }

  /** How many open lines of the drawing are engraved. */
  engravedLines(item: StagedArtwork, geometry: ArtworkGeometry): number {
    const skip = new Set(item.skipLines ?? []);
    return geometry.lines.filter((_, i) => !skip.has(i)).length;
  }

  /** How many engraved open lines have no depth of their own (they take the job depth). */
  linesWithoutDepth(item: StagedArtwork, geometry: ArtworkGeometry): number {
    const skip = new Set(item.skipLines ?? []);
    const own = item.lineDepths ?? {};
    return geometry.lines.filter((_, i) => !skip.has(i) && own[String(i)] === undefined).length;
  }

  /** Suggested mode per shape: DXF shapes are parts; images follow the shape analysis. */
  suggested(
    item: StagedArtwork,
    analysis: ArtworkAnalysis,
    tool: ArtworkTool,
    geometry: ArtworkGeometry,
  ): RegionMode[] {
    if (item.source === 'dxf' && !isVbit(tool)) {
      return analysis.regions.map((r) =>
        geometry.regions[r.index]?.insideOtherLayer ? 'cutout' : 'part',
      );
    }
    return analysis.regions.map((r) => r.suggestedMode);
  }

  /** Geometry and analysis for the current settings (cached for repeated reads). */
  analyze(item: StagedArtwork, stock: Workpiece, tool: ArtworkTool) {
    const width = this.width(item, stock, tool);
    if (width <= 0) {
      throw new ArtworkError('ARTWORK_TOO_LARGE', 'The workpiece is too small for this artwork');
    }
    const probeDepth = item.depthMm ?? 1;
    // The drawing is parsed again only when its size changes; copies and placement reuse it.
    const drawingKey = JSON.stringify([item.id, item.svg.length, width]);
    if (this.drawing?.key !== drawingKey) {
      this.drawing = { key: drawingKey, geometry: artworkGeometry(item.svg, width) };
    }
    const key = JSON.stringify([
      drawingKey,
      tool,
      probeDepth,
      item.modes,
      item.copies,
      item.layout,
      item.texts,
      item.drawnLines,
      item.shapeSettings,
    ]);
    if (this.cache?.key !== key) {
      const placed = layoutGeometry(
        this.drawing.geometry,
        item.copies ?? [],
        item.layout ?? {},
        item.texts ?? [],
        item.drawnLines ?? [],
      );
      // Shapes cut along their outline only have no holes for the analysis and the page either.
      const bare = new Set(this.outerOnly(item, placed));
      const geometry = bare.size
        ? {
            ...placed,
            regions: placed.regions.map((r) =>
              bare.has(r.index) ? { ...r, loops: r.loops.slice(0, 1) } : r,
            ),
          }
        : placed;
      const modes = this.modes(item, geometry, tool);
      const analysis = analyzeArtwork(geometry, tool, probeDepth, modes);
      this.cache = { key, geometry, placed, analysis };
    }
    const { geometry, placed, analysis } = this.cache;
    return { width, geometry, placed, analysis, modes: this.modes(item, geometry, tool) };
  }

  modes(item: StagedArtwork, geometry: ArtworkGeometry, tool: ArtworkTool): RegionMode[] {
    // An erased drawing element is never cut; its operation stays stored for undo.
    return this.storedModes(item, geometry, tool).map((m, i) =>
      item.shapeSettings?.[String(i)]?.erased ? 'skip' : m,
    );
  }

  /** The operations as set, erased elements included. */
  private storedModes(
    item: StagedArtwork,
    geometry: ArtworkGeometry,
    tool: ArtworkTool,
  ): RegionMode[] {
    const fallback = this.defaultMode(tool, item);
    // A DXF contour inside a shape on another layer is a bore of that shape: cut out, not a part
    // with tabs (Estlcam cuts it as "Ausschnitt").
    const inner: RegionMode = fallback === 'part' ? 'cutout' : fallback;
    return geometry.regions.map(
      (r) =>
        item.modes?.[r.index] ??
        (r.copyOf !== undefined ? item.modes?.[r.copyOf] : undefined) ??
        (r.insideOtherLayer ? inner : fallback),
    );
  }

  /** Effective depth: explicit, else the V-bit suggestion; null when the operator must choose. */
  depth(item: StagedArtwork, analysis: ArtworkAnalysis, tool: ArtworkTool): number | null {
    return item.depthMm ?? (isVbit(tool) ? analysis.suggestedDepthMm : null);
  }

  update(
    item: StagedArtwork,
    stock: Workpiece,
    tool: ArtworkTool,
    change: {
      allModes?: RegionMode | undefined;
      useSuggestions?: boolean | undefined;
      modes?: Record<string, RegionMode> | undefined;
      layerModes?: Record<string, RegionMode> | undefined;
      depthMm?: number | undefined;
      widthMm?: number | undefined;
      name?: string | undefined;
      tabs?:
        | {
            count?: number | undefined;
            widthMm?: number | undefined;
            heightMm?: number | undefined;
            round?: boolean | undefined;
          }
        | undefined;
      autoTabs?: (AutoTabSettings & { shapes?: number[] | undefined }) | undefined;
      finishMm?: number | undefined;
      overcutMm?: number | undefined;
      direction?: 'as-drawn' | 'climb' | 'conventional' | undefined;
      rampMm?: number | undefined;
      rampAngleDeg?: number | undefined;
      rotationDeg?: number | undefined;
      rotationCenterMm?: [number, number] | null | undefined;
      arcs?: boolean | undefined;
      leadInMm?: number | undefined;
      startPoints?: Record<string, [number, number][]> | undefined;
      leadPoints?: Record<string, [number, number][]> | undefined;
      partOrder?: number[] | undefined;
      tabPoints?: Record<string, [number, number][]> | undefined;
      cornerOvercuts?: Record<string, [number, number][]> | undefined;
      autoOvercuts?: { shapes: number[]; minAngleDeg: number; maxAngleDeg: number } | undefined;
      groups?: number[][] | undefined;
      copies?: AddedShape[] | undefined;
      texts?: ArtworkText[] | undefined;
      drawnLines?: [number, number][][] | undefined;
      layout?: Record<string, ShapePlacement> | undefined;
      depthPerPassMm?: number | null | undefined;
      feedRateMmPerMin?: number | null | undefined;
      plungeRateMmPerMin?: number | null | undefined;
      stepoverPercent?: number | null | undefined;
      safeZMm?: number | null | undefined;
      origin?: ArtworkOrigin | undefined;
      stockAtMm?: [number, number] | null | undefined;
      originPoint?: [number, number] | undefined;
      shapeSettings?: Record<string, ShapeSettingsChange> | undefined;
      lineModes?: Record<string, 'outline' | 'skip'> | undefined;
      allLines?: 'outline' | 'skip' | undefined;
      lineDepths?: Record<string, number | null> | undefined;
      lineStarts?: Record<string, [number, number] | null> | undefined;
      lineSides?: Record<string, EngraveSide | 'centre' | null> | undefined;
      lineOrders?: Record<string, number | null> | undefined;
      lineLocks?: Record<string, boolean> | undefined;
      unlockAll?: boolean | undefined;
      erase?:
        | {
            shapes?: Record<string, boolean> | undefined;
            lines?: Record<string, boolean> | undefined;
          }
        | undefined;
      toolpathToDrawing?: number[] | undefined;
      outlineText?:
        | {
            text: string;
            sizeMm: number;
            xMm: number;
            yMm: number;
            style: OutlineTextStyle;
            align?: 'left' | 'centre' | 'right' | undefined;
            frame?: OutlineFrame | undefined;
            depthMm?: number | undefined;
          }
        | undefined;
      qrCode?:
        | {
            pngBase64: string;
            style: QrStyle;
            sizeMm: number;
            overlapMm?: number | undefined;
            invert?: boolean | undefined;
            xMm: number;
            yMm: number;
            depthMm?: number | undefined;
          }
        | undefined;
      zeroCentre?: boolean | undefined;
      zeroMargin?: ZeroMargin | undefined;
    },
    /** Diameter of a library tool by id, for objects with their own tool. */
    toolDiameter: (toolId: string) => number | null = () => null,
  ): void {
    // The workpiece stays where it is once objects move or contours are drawn on it (Estlcam):
    // pin it where it lay before the change.
    if (change.stockAtMm !== undefined) {
      item.stockAtMm = change.stockAtMm;
    } else if (
      !item.stockAtMm &&
      (change.layout !== undefined || change.drawnLines !== undefined)
    ) {
      item.stockAtMm = this.stockCorner(item, stock, tool).map(r2) as [number, number];
    }
    if (change.name) item.name = change.name;
    if (change.tabs) {
      const set = Object.fromEntries(
        Object.entries(change.tabs).filter(([, v]) => v !== undefined),
      ) as Partial<TabSettings>;
      item.tabs = { ...this.tabs(item), ...set };
    }
    if (change.overcutMm !== undefined) item.overcutMm = change.overcutMm;
    if (change.finishMm !== undefined) item.finishMm = change.finishMm;
    if (change.originPoint !== undefined) {
      item.originPoint = change.originPoint;
      item.origin = 'point';
    }
    if (change.origin !== undefined) item.origin = change.origin;
    if (change.direction !== undefined) item.direction = change.direction;
    if (change.rampMm !== undefined) item.rampMm = change.rampMm;
    if (change.rampAngleDeg !== undefined) item.rampAngleDeg = change.rampAngleDeg;
    if (change.rotationDeg !== undefined) item.rotationDeg = change.rotationDeg || null;
    if (change.rotationCenterMm !== undefined) {
      const c = change.rotationCenterMm;
      item.rotationCenterMm = c && (c[0] !== 0 || c[1] !== 0) ? c : null;
    }
    if (change.arcs !== undefined) item.arcs = change.arcs;
    if (change.leadInMm !== undefined) item.leadInMm = change.leadInMm;
    if (change.startPoints !== undefined) {
      const next = { ...(item.startPoints ?? {}) };
      for (const [shape, points] of Object.entries(change.startPoints)) {
        if (points.length === 0) delete next[shape];
        else next[shape] = points;
      }
      item.startPoints = next;
    }
    if (change.leadPoints !== undefined) {
      const next = { ...(item.leadPoints ?? {}) };
      for (const [shape, points] of Object.entries(change.leadPoints)) {
        if (points.length === 0) delete next[shape];
        else next[shape] = points;
      }
      item.leadPoints = next;
    }
    if (change.tabPoints !== undefined) {
      const next = { ...(item.tabPoints ?? {}) };
      for (const [shape, points] of Object.entries(change.tabPoints)) {
        if (points.length === 0) delete next[shape];
        else next[shape] = points;
      }
      item.tabPoints = next;
    }
    if (change.cornerOvercuts !== undefined) {
      const next = { ...(item.cornerOvercuts ?? {}) };
      for (const [shape, points] of Object.entries(change.cornerOvercuts)) {
        if (points.length === 0) delete next[shape];
        else next[shape] = points;
      }
      item.cornerOvercuts = next;
    }
    // Estlcam Toolpath to drawing: the contour paths of the objects become drawing contours
    // without an operation, and the objects themselves are switched off.
    let copies = change.copies;
    const turnedOff: number[] = [];
    if (change.toolpathToDrawing?.length) {
      const { geometry: now, modes: current } = this.analyze(item, stock, tool);
      const contours: AddedShape[] = [];
      for (const i of new Set(change.toolpathToDrawing)) {
        const region = now.regions[i];
        if (!region) {
          throw new ArtworkError(
            'SHAPE_UNKNOWN',
            `Shape ${i} does not exist (0..${now.regions.length - 1})`,
          );
        }
        const own = item.shapeSettings?.[String(i)];
        const d = (own?.toolId ? toolDiameter(own.toolId) : null) ?? tool.diameterMm;
        const loops = toolpathContours(region, current[i]!, d / 2, own?.side);
        if (!loops?.length) {
          throw new ArtworkError(
            'TOOLPATH_NONE',
            `Shape ${i}: ${current[i]} has no contour toolpath to turn into a drawing contour`,
          );
        }
        for (const l of loops) {
          contours.push({ points: l.slice(0, -1).map(([x, y]) => [r3(x), r3(y)]) });
        }
        turnedOff.push(i);
      }
      const before = copies ?? item.copies ?? [];
      const drawnCount = this.drawing?.geometry.regions.length ?? 0;
      turnedOff.push(...contours.map((_, k) => drawnCount + before.length + k));
      copies = [...before, ...contours];
    }
    // Text in an outline font (Estlcam text styles): its contours are added as drawn contours, each
    // with the operation of the style, and grouped.
    let outline: {
      first: number;
      operations: { mode: RegionMode; side?: 'left' | 'right' | undefined }[];
      depthMm?: number | undefined;
    } | null = null;
    if (change.outlineText) {
      const t = change.outlineText;
      const bad = unsupportedOutlineCharacters(t.text).filter((c) => c !== ' ');
      if (bad.length) {
        throw new ArtworkError(
          'TEXT_UNSUPPORTED',
          `The outline font has no ${bad.map((c) => `"${c}"`).join(', ')}`,
        );
      }
      const plan = planOutlineText(t.text, {
        sizeMm: t.sizeMm,
        style: t.style,
        x: t.xMm,
        y: t.yMm,
        ...(t.align ? { align: t.align } : {}),
        ...(t.frame ? { frame: t.frame } : {}),
      });
      if (!plan.contours.length) {
        throw new ArtworkError('TEXT_EMPTY', 'The text has no letters to draw');
      }
      // The number of drawn shapes comes from the parsed drawing: parse this one now.
      this.analyze(item, stock, tool);
      const before = copies ?? item.copies ?? [];
      const first = (this.drawing?.geometry.regions.length ?? 0) + before.length;
      copies = [
        ...before,
        ...plan.contours.map((c) => ({
          points: c.points.map(([x, y]) => [r3(x), r3(y)] as [number, number]),
        })),
      ];
      outline = { first, operations: plan.operations, depthMm: t.depthMm };
    }
    // QR code (Estlcam QR function): a picture of a code, one area per dark module.
    if (change.qrCode) {
      const q = change.qrCode;
      let grid;
      try {
        grid = readQrGrid(decodeImage(Buffer.from(q.pngBase64, 'base64'), 800), q.invert ?? false);
      } catch (e) {
        throw new ArtworkError('QR_UNREADABLE', e instanceof Error ? e.message : String(e));
      }
      this.analyze(item, stock, tool);
      const plan = planQr(grid, {
        style: q.style,
        sizeMm: q.sizeMm,
        toolDiameterMm: tool.diameterMm,
        overlapMm: q.overlapMm ?? 0,
        x: q.xMm,
        y: q.yMm,
      });
      if (!plan.contours.length)
        throw new ArtworkError('QR_EMPTY', 'The picture has no module to cut');
      const before = copies ?? item.copies ?? [];
      const first = (this.drawing?.geometry.regions.length ?? 0) + before.length;
      copies = [
        ...before,
        ...plan.contours.map((c) => ({
          points: c.map(([x, y]) => [r3(x), r3(y)] as [number, number]),
        })),
      ];
      outline = {
        first,
        operations: plan.contours.map(() => ({ mode: plan.mode })),
        depthMm: q.depthMm,
      };
    }
    const previousCopies = item.copies;
    if (copies !== undefined) item.copies = copies;
    if (change.drawnLines !== undefined) {
      item.drawnLines = change.drawnLines.length ? change.drawnLines : null;
    }
    if (change.texts !== undefined) {
      // The line check reads the parsed drawing: parse this one now (the cache may hold another
      // drawing, or none right after the import).
      if (change.texts.some((t) => t.line !== undefined)) this.analyze(item, stock, tool);
      for (const t of change.texts) {
        const bad = unsupportedCharacters(t.text, t.font).filter((c) => c !== ' ');
        if (bad.length) {
          throw new ArtworkError(
            'TEXT_UNSUPPORTED',
            `The font ${FONT_NAMES[t.font ?? 'stroke']} has no ${bad.map((c) => `"${c}"`).join(', ')}`,
          );
        }
        if (t.line !== undefined && !(t.line < this.drawingLines(item))) {
          throw new ArtworkError('LINE_UNKNOWN', `The drawing has no open line ${t.line}`);
        }
      }
      item.texts = change.texts.length ? change.texts : null;
    }
    if (change.layout !== undefined) {
      const next = { ...(item.layout ?? {}) };
      for (const [shape, place] of Object.entries(change.layout)) {
        if (isNeutralPlacement(place)) delete next[shape];
        else next[shape] = place;
      }
      item.layout = next;
    }
    if (change.partOrder !== undefined) item.partOrder = [...new Set(change.partOrder)];
    if (change.depthPerPassMm !== undefined) item.depthPerPassMm = change.depthPerPassMm;
    if (change.feedRateMmPerMin !== undefined) item.feedRateMmPerMin = change.feedRateMmPerMin;
    if (change.plungeRateMmPerMin !== undefined) {
      item.plungeRateMmPerMin = change.plungeRateMmPerMin;
    }
    if (change.stepoverPercent !== undefined) item.stepoverPercent = change.stepoverPercent;
    if (change.safeZMm !== undefined) item.safeZMm = change.safeZMm;
    if (change.depthMm !== undefined) item.depthMm = change.depthMm;
    if (change.widthMm !== undefined) {
      const max = this.maxWidth(item, stock, tool);
      if (change.widthMm > max + 1e-6) {
        throw new ArtworkError(
          'ARTWORK_TOO_LARGE',
          `At most ${Math.floor(max)} mm wide fits the workpiece with tool clearance`,
        );
      }
      // Tab points belong to the old size.
      if (item.widthMm !== change.widthMm && change.tabPoints === undefined) item.tabPoints = {};
      if (item.widthMm !== change.widthMm && change.startPoints === undefined)
        item.startPoints = {};
      if (item.widthMm !== change.widthMm && change.leadPoints === undefined) item.leadPoints = {};
      if (item.widthMm !== change.widthMm && change.cornerOvercuts === undefined)
        item.cornerOvercuts = {};
      item.widthMm = change.widthMm;
    }
    const { geometry, analysis } = this.analyze(item, stock, tool);
    const originals = this.drawing?.geometry.regions.length ?? 0;
    if (copies?.some((c) => typeof c === 'number' && c >= originals)) {
      item.copies = previousCopies ?? null;
      throw new ArtworkError(
        'SHAPE_UNKNOWN',
        `A copy needs an existing shape of the drawing (0..${originals - 1})`,
      );
    }
    const drawn = this.drawing?.geometry.regions ?? [];
    if (copies?.some((c) => typeof c !== 'number' && !addedRegion(drawn, c, 0))) {
      item.copies = previousCopies ?? null;
      throw new ArtworkError(
        'SHAPE_UNKNOWN',
        'A drawn contour needs an area (3 points or more); a contour copy needs an existing shape and loop (get_artwork lists the holes)',
      );
    }
    if (copies) {
      // Placements of copies that no longer exist go away.
      const last = originals + copies.length;
      item.layout = Object.fromEntries(
        Object.entries(item.layout ?? {}).filter(([k]) => Number(k) < last),
      );
    }
    let next = this.storedModes(item, geometry, tool);
    if (change.allModes) next = next.map(() => change.allModes!);
    if (change.useSuggestions) next = this.suggested(item, analysis, tool, geometry);
    for (const [index, mode] of Object.entries(change.modes ?? {})) {
      const i = Number(index);
      if (!(i >= 0 && i < geometry.regions.length)) {
        throw new ArtworkError(
          'SHAPE_UNKNOWN',
          `Shape ${i} does not exist (0..${geometry.regions.length - 1})`,
        );
      }
      next[i] = mode;
    }
    const known = new Set(geometry.regions.map((r) => r.layer).filter((l) => l !== null));
    for (const [layer, mode] of Object.entries(change.layerModes ?? {})) {
      if (!known.has(layer)) {
        throw new ArtworkError(
          'LAYER_UNKNOWN',
          `Layer "${layer}" does not exist (${[...known].join(', ') || 'the drawing has no layers'})`,
        );
      }
      geometry.regions.forEach((r) => {
        if (r.layer === layer) next[r.index] = mode;
      });
    }
    for (const i of turnedOff) next[i] = 'skip';
    if (outline) {
      const settings = { ...(item.shapeSettings ?? {}) };
      outline.operations.forEach((op, k) => {
        const index = outline.first + k;
        next[index] = op.mode;
        const own: ShapeSettings = { ...settings[String(index)] };
        if (op.side) own.side = op.side;
        if (outline.depthMm !== undefined && op.mode !== 'island') own.depthMm = outline.depthMm;
        if (Object.keys(own).length) settings[String(index)] = own;
      });
      item.shapeSettings = settings;
      // One text is one group: a click takes all its letters (Estlcam).
      item.groups = normalGroups([
        ...(item.groups ?? []),
        outline.operations.map((_, k) => outline.first + k),
      ]);
    }
    for (const i of change.partOrder ?? []) {
      if (i >= geometry.regions.length) {
        throw new ArtworkError(
          'SHAPE_UNKNOWN',
          `Shape ${i} does not exist (0..${geometry.regions.length - 1})`,
        );
      }
    }
    if (change.shapeSettings) {
      const settings: Record<string, ShapeSettings> = { ...(item.shapeSettings ?? {}) };
      for (const [index, set] of Object.entries(change.shapeSettings)) {
        const i = Number(index);
        if (!(Number.isInteger(i) && i >= 0 && i < geometry.regions.length)) {
          throw new ArtworkError(
            'SHAPE_UNKNOWN',
            `Shape ${index} does not exist (0..${geometry.regions.length - 1})`,
          );
        }
        const current: ShapeSettings = { ...(settings[String(i)] ?? {}) };
        if (set.depthMm === null) delete current.depthMm;
        else if (set.depthMm !== undefined) current.depthMm = set.depthMm;
        if (set.finishMm === null) delete current.finishMm;
        else if (set.finishMm !== undefined) current.finishMm = set.finishMm;
        if (set.startDepthMm === null || set.startDepthMm === 0) delete current.startDepthMm;
        else if (set.startDepthMm !== undefined) current.startDepthMm = set.startDepthMm;
        if (set.order === null || set.order === 0) delete current.order;
        else if (set.order !== undefined) current.order = set.order;
        if (set.name === null || set.name?.trim() === '') delete current.name;
        else if (set.name !== undefined) current.name = set.name.trim();
        if (set.locked === null || set.locked === false) delete current.locked;
        else if (set.locked === true) current.locked = true;
        if (set.holes === null || set.holes === true) delete current.holes;
        else if (set.holes === false) current.holes = false;
        if (set.toolId === null) delete current.toolId;
        else if (set.toolId !== undefined) current.toolId = set.toolId;
        if (set.pocketing === null || set.pocketing === 'parallel') delete current.pocketing;
        else if (set.pocketing !== undefined) current.pocketing = set.pocketing;
        if (set.thread === null || set.thread === 'inside-right') delete current.thread;
        else if (set.thread !== undefined) current.thread = set.thread;
        if (set.side === null || set.side === 'centre') delete current.side;
        else if (set.side !== undefined) current.side = set.side;
        if (set.chamferMm === null || set.chamferMm === 0) delete current.chamferMm;
        else if (set.chamferMm !== undefined) current.chamferMm = set.chamferMm;
        if (set.chamferToolId === null) delete current.chamferToolId;
        else if (set.chamferToolId !== undefined) current.chamferToolId = set.chamferToolId;
        if (set.finishToolId === null) delete current.finishToolId;
        else if (set.finishToolId !== undefined) current.finishToolId = set.finishToolId;
        if (set.pocketToolId === null) delete current.pocketToolId;
        else if (set.pocketToolId !== undefined) current.pocketToolId = set.pocketToolId;
        if (set.tabs === null) delete current.tabs;
        else if (set.tabs !== undefined) {
          const fields = Object.fromEntries(
            Object.entries(set.tabs).filter(([, v]) => v !== undefined),
          ) as Partial<TabSettings>;
          current.tabs = { ...(current.tabs ?? {}), ...fields };
        }
        if (Object.keys(current).length === 0) delete settings[String(i)];
        else settings[String(i)] = current;
      }
      item.shapeSettings = settings;
    }
    // Estlcam: a lead-in cannot be combined with tabs. A new lead-in takes the tabs of its shape
    // away; tabs placed by hand take the lead-in away.
    for (const [k, points] of Object.entries(change.leadPoints ?? {})) {
      if (!points.length) continue;
      const tabPoints = { ...(item.tabPoints ?? {}) };
      delete tabPoints[k];
      item.tabPoints = tabPoints;
      const settings = { ...(item.shapeSettings ?? {}) };
      settings[k] = { ...settings[k], tabs: { ...settings[k]?.tabs, count: 0 } };
      item.shapeSettings = settings;
    }
    for (const [k, points] of Object.entries(change.tabPoints ?? {})) {
      if (!points.length || change.leadPoints?.[k]?.length || !item.leadPoints?.[k]) continue;
      const leadPoints = { ...item.leadPoints };
      delete leadPoints[k];
      item.leadPoints = leadPoints;
    }
    if (change.allLines !== undefined || change.lineModes !== undefined) {
      const count = geometry.lines.length;
      // allLines applies to the drawing's own lines; text lines keep their choice.
      const own = this.drawingLines(item);
      const kept = (item.skipLines ?? []).filter((i) => change.allLines === undefined || i >= own);
      const skip = new Set(
        change.allLines === 'skip' ? [...kept, ...Array.from({ length: own }, (_, i) => i)] : kept,
      );
      for (const [k, mode] of Object.entries(change.lineModes ?? {})) {
        const i = Number(k);
        if (!(i < count)) {
          throw new ArtworkError('LINE_UNKNOWN', `Open line ${k} does not exist (0..${count - 1})`);
        }
        if (mode === 'skip') skip.add(i);
        else skip.delete(i);
      }
      // An erased line stays out of the job whatever its operation says.
      for (const k of Object.keys(item.erasedLines ?? {})) skip.add(Number(k));
      item.skipLines = [...skip].sort((a, b) => a - b);
    }
    if (change.lineDepths !== undefined) {
      const count = geometry.lines.length;
      const depths = { ...(item.lineDepths ?? {}) };
      for (const [k, v] of Object.entries(change.lineDepths)) {
        const i = Number(k);
        if (!(i < count)) {
          throw new ArtworkError('LINE_UNKNOWN', `Open line ${k} does not exist (0..${count - 1})`);
        }
        if (v === null) delete depths[String(i)];
        else depths[String(i)] = v;
      }
      item.lineDepths = Object.keys(depths).length ? depths : null;
    }
    if (change.lineStarts !== undefined) {
      const count = geometry.lines.length;
      const starts = { ...(item.lineStarts ?? {}) };
      for (const [k, v] of Object.entries(change.lineStarts)) {
        const i = Number(k);
        if (!(i < count)) {
          throw new ArtworkError('LINE_UNKNOWN', `Open line ${k} does not exist (0..${count - 1})`);
        }
        const line = geometry.lines[i]!;
        if (v === null) delete starts[String(i)];
        else {
          // Estlcam: only an end of the line can be its start.
          const [a, b] = [line[0]!, line[line.length - 1]!];
          const end =
            Math.hypot(b[0] - v[0], b[1] - v[1]) < Math.hypot(a[0] - v[0], a[1] - v[1]) ? b : a;
          starts[String(i)] = [r2(end[0]), r2(end[1])];
        }
      }
      item.lineStarts = Object.keys(starts).length ? starts : null;
    }
    if (change.lineSides !== undefined) {
      const count = geometry.lines.length;
      const sides = { ...(item.lineSides ?? {}) };
      for (const [k, v] of Object.entries(change.lineSides)) {
        const i = Number(k);
        if (!(i < count)) {
          throw new ArtworkError('LINE_UNKNOWN', `Open line ${k} does not exist (0..${count - 1})`);
        }
        if (v === null || v === 'centre') delete sides[String(i)];
        else sides[String(i)] = v;
      }
      item.lineSides = Object.keys(sides).length ? sides : null;
    }
    if (change.lineLocks !== undefined) {
      const count = geometry.lines.length;
      const locks = new Set(item.lineLocks ?? []);
      for (const [k, v] of Object.entries(change.lineLocks)) {
        const i = Number(k);
        if (!(i < count)) {
          throw new ArtworkError('LINE_UNKNOWN', `Open line ${k} does not exist (0..${count - 1})`);
        }
        if (v) locks.add(i);
        else locks.delete(i);
      }
      item.lineLocks = locks.size ? [...locks].sort((a, b) => a - b) : null;
    }
    // Estlcam Delete with the Drawing filter: the drawing itself goes (not shown, not cut). An
    // erased line remembers its operation, so undo brings it back as it was.
    if (change.erase?.shapes) {
      const count = geometry.regions.length;
      const settings = { ...(item.shapeSettings ?? {}) };
      for (const [k, on] of Object.entries(change.erase.shapes)) {
        if (!(Number(k) < count)) {
          throw new ArtworkError('SHAPE_UNKNOWN', `Shape ${k} does not exist (0..${count - 1})`);
        }
        const { erased: _, ...rest } = settings[k] ?? {};
        if (on) settings[k] = { ...rest, erased: true };
        else if (Object.keys(rest).length) settings[k] = rest;
        else delete settings[k];
      }
      item.shapeSettings = settings;
    }
    if (change.erase?.lines) {
      const count = geometry.lines.length;
      const erased = { ...(item.erasedLines ?? {}) };
      const skip = new Set(item.skipLines ?? []);
      for (const [k, on] of Object.entries(change.erase.lines)) {
        const i = Number(k);
        if (!(i < count)) {
          throw new ArtworkError('LINE_UNKNOWN', `Open line ${k} does not exist (0..${count - 1})`);
        }
        if (on && !erased[k]) {
          erased[k] = skip.has(i) ? 'skip' : 'outline';
          skip.add(i);
        } else if (!on && erased[k]) {
          if (erased[k] === 'outline') skip.delete(i);
          delete erased[k];
        }
      }
      item.erasedLines = Object.keys(erased).length ? erased : null;
      item.skipLines = [...skip].sort((a, b) => a - b);
    }
    // Estlcam Alle entsperren: every object and line can be selected again.
    if (change.unlockAll) {
      item.lineLocks = null;
      if (item.shapeSettings) {
        const settings: Record<string, ShapeSettings> = {};
        for (const [k, v] of Object.entries(item.shapeSettings)) {
          const { locked: _, ...rest } = v;
          if (Object.keys(rest).length) settings[k] = rest;
        }
        item.shapeSettings = settings;
      }
    }
    if (change.lineOrders !== undefined) {
      const count = geometry.lines.length;
      const orders = { ...(item.lineOrders ?? {}) };
      for (const [k, v] of Object.entries(change.lineOrders)) {
        const i = Number(k);
        if (!(i < count)) {
          throw new ArtworkError('LINE_UNKNOWN', `Open line ${k} does not exist (0..${count - 1})`);
        }
        if (v === null || v === 0) delete orders[String(i)];
        else orders[String(i)] = v;
      }
      item.lineOrders = Object.keys(orders).length ? orders : null;
    }
    item.modes = next;
    if (change.autoTabs) {
      const { shapes, ...settings } = change.autoTabs;
      for (const i of shapes ?? []) {
        if (i >= geometry.regions.length) {
          throw new ArtworkError(
            'SHAPE_UNKNOWN',
            `Shape ${i} does not exist (0..${geometry.regions.length - 1})`,
          );
        }
      }
      const placed = autoTabPoints(
        geometry,
        {
          tool,
          modes: next,
          defaultMode: this.defaultMode(tool, item),
          startPoints: (item.startPoints ?? {}) as Record<number, [number, number][]>,
        },
        shapes ?? geometry.regions.map((r) => r.index),
        // A maximum below the minimum lowers the minimum (Estlcam dialog).
        { ...settings, minCount: Math.min(settings.minCount, settings.maxCount) },
      );
      const points = { ...(item.tabPoints ?? {}) };
      for (const [k, v] of Object.entries(placed)) {
        if (v.length) points[k] = v;
        else delete points[k];
      }
      item.tabPoints = points;
    }
    if (change.groups !== undefined) {
      for (const i of change.groups.flat()) {
        if (i >= geometry.regions.length) {
          throw new ArtworkError(
            'SHAPE_UNKNOWN',
            `Shape ${i} does not exist (0..${geometry.regions.length - 1})`,
          );
        }
      }
      item.groups = normalGroups(change.groups);
    }
    if (change.autoOvercuts) {
      const { shapes, ...range } = change.autoOvercuts;
      for (const i of shapes) {
        if (i >= geometry.regions.length) {
          throw new ArtworkError(
            'SHAPE_UNKNOWN',
            `Shape ${i} does not exist (0..${geometry.regions.length - 1})`,
          );
        }
      }
      if (range.minAngleDeg > range.maxAngleDeg) {
        throw new ArtworkError('ANGLE_RANGE', 'The minimum angle is above the maximum angle');
      }
      const found = autoOvercutCorners(geometry, next, this.defaultMode(tool, item), shapes, range);
      const overcuts = { ...(item.cornerOvercuts ?? {}) };
      for (const [k, corners] of Object.entries(found)) {
        const had = overcuts[k] ?? [];
        const added = corners.filter((c) =>
          had.every((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) > 1e-3),
        );
        if (had.length + added.length) overcuts[k] = [...had, ...added];
      }
      item.cornerOvercuts = overcuts;
    }
    // Estlcam Nullpunkt → Center or Margin: last, so operations set in the same call count.
    if (change.zeroCentre || change.zeroMargin) {
      item.stockAtMm = this.zeroFromToolpaths(item, stock, tool, toolDiameter, change.zeroMargin);
      item.origin = 'stock';
    }
    this.save();
  }

  /**
   * Bounds [x0, y0, x1, y1] of what the tool cuts: the outer edges of the toolpaths (Estlcam
   * "outermost toolpath edges"), or with `centreLine` the path of the tool centre. A part is cut
   * outside its contour, so its edge lies one tool diameter out; an engraved line one radius to
   * each side; pockets, holes and cut-outs stay inside their contour.
   */
  toolpathBounds(
    item: StagedArtwork,
    stock: Workpiece,
    tool: ArtworkTool,
    toolDiameter: (toolId: string) => number | null,
    centreLine = false,
  ): [number, number, number, number] | null {
    const { geometry, modes } = this.analyze(item, stock, tool);
    const radiusOf = (index: number) => {
      const own = item.shapeSettings?.[String(index)]?.toolId;
      return ((own ? toolDiameter(own) : null) ?? tool.diameterMm) / 2;
    };
    const xs: number[] = [];
    const ys: number[] = [];
    const add = (x0: number, y0: number, x1: number, y1: number, grow: number) => {
      xs.push(x0 - grow, x1 + grow);
      ys.push(y0 - grow, y1 + grow);
    };
    for (const region of geometry.regions) {
      const mode = modes[region.index] ?? 'skip';
      if (mode === 'skip' || mode === 'island') continue;
      const r = radiusOf(region.index);
      if (mode === 'drill') {
        const cx = (region.minX + region.maxX) / 2;
        const cy = (region.minY + region.maxY) / 2;
        add(cx, cy, cx, cy, centreLine ? 0 : r);
        continue;
      }
      const outside = mode === 'part' || mode === 'part-open';
      const grow = outside
        ? centreLine
          ? r
          : 2 * r
        : mode === 'outline'
          ? centreLine
            ? 0
            : r
          : centreLine
            ? -r
            : 0;
      add(region.minX, region.minY, region.maxX, region.maxY, grow);
    }
    const skip = new Set(item.skipLines ?? []);
    const r = tool.diameterMm / 2;
    geometry.lines.forEach((line, i) => {
      if (skip.has(i)) return;
      for (const [x, y] of line) add(x, y, x, y, centreLine ? 0 : r);
    });
    if (!xs.length) return null;
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  /**
   * Front-left corner of the workpiece, which is X0 Y0, from the toolpaths (Estlcam Nullpunkt):
   * without margins the toolpaths sit centred on the workpiece (Center); a left or front margin
   * keeps that distance between the workpiece edge and the outermost toolpath edge, a right or
   * back margin does the same at the far edge, through the workpiece size. An axis without a
   * margin keeps its zero.
   */
  private zeroFromToolpaths(
    item: StagedArtwork,
    stock: Workpiece,
    tool: ArtworkTool,
    toolDiameter: (toolId: string) => number | null,
    margin: ZeroMargin | undefined,
  ): [number, number] {
    const b = this.toolpathBounds(item, stock, tool, toolDiameter, margin?.centreLine ?? false);
    if (!b) {
      throw new ArtworkError(
        'NOTHING_CUT',
        'No object has an operation yet, so there is no toolpath to place the zero by.',
      );
    }
    const [x0, y0, x1, y1] = b;
    if (!margin) {
      return [r2((x0 + x1 - stock.widthMm) / 2), r2((y0 + y1 - stock.depthMm) / 2)];
    }
    const [cx, cy] = this.stockCorner(item, stock, tool);
    const x =
      margin.leftMm !== undefined
        ? x0 - margin.leftMm
        : margin.rightMm !== undefined
          ? x1 + margin.rightMm - stock.widthMm
          : cx;
    const y =
      margin.frontMm !== undefined
        ? y0 - margin.frontMm
        : margin.backMm !== undefined
          ? y1 + margin.backMm - stock.depthMm
          : cy;
    return [r2(x), r2(y)];
  }

  /**
   * Shapes of one tool group; the others are skipped. A drawing that needs a V-bit and a flat end
   * mill is cut as two jobs (ADR-0005: no tool change inside a job).
   */
  /** The tool id of one object: its own, its source's, else the drawing's (null = installed). */
  shapeToolId(item: StagedArtwork, region: { index: number; copyOf?: number }): string | null {
    const own = item.shapeSettings?.[String(region.index)]?.toolId;
    const source =
      region.copyOf !== undefined ? item.shapeSettings?.[String(region.copyOf)]?.toolId : undefined;
    return own ?? source ?? item.toolId ?? null;
  }

  /** Chamfer of one object (own, else its source's): width and tool, or null without one. */
  shapeChamfer(
    item: StagedArtwork,
    region: { index: number; copyOf?: number },
  ): { widthMm: number; toolId: string | null } | null {
    const pick = (i: number | undefined) =>
      i === undefined ? undefined : item.shapeSettings?.[String(i)];
    const own = pick(region.index);
    const source = pick(region.copyOf);
    const widthMm = own?.chamferMm ?? source?.chamferMm;
    if (!widthMm) return null;
    return { widthMm, toolId: own?.chamferToolId ?? source?.chamferToolId ?? null };
  }

  /**
   * The tool of an object's finishing pass when it is not the object's own: only with a finishing
   * allowance, and only for operations that have a finishing pass.
   */
  shapeFinishTool(
    item: StagedArtwork,
    region: { index: number; copyOf?: number },
    mode: RegionMode | undefined,
  ): string | null {
    if (!mode || !FINISH_MODES.includes(mode)) return null;
    const pick = (i: number | undefined) =>
      i === undefined ? undefined : item.shapeSettings?.[String(i)];
    const own = pick(region.index);
    const source = pick(region.copyOf);
    const toolId = own?.finishToolId ?? source?.finishToolId;
    const allowance = own?.finishMm ?? source?.finishMm ?? item.finishMm ?? 0;
    if (!toolId || !(allowance > 0)) return null;
    return toolId === (this.shapeToolId(item, region) ?? 'installed') ? null : toolId;
  }

  /** The pocketing tool of a pocket when it is not the object's own tool, else null. */
  shapePocketTool(
    item: StagedArtwork,
    region: { index: number; copyOf?: number },
    mode: RegionMode | undefined,
  ): string | null {
    if (mode !== 'pocket') return null;
    const pick = (i: number | undefined) =>
      i === undefined ? undefined : item.shapeSettings?.[String(i)];
    const toolId = pick(region.index)?.pocketToolId ?? pick(region.copyOf)?.pocketToolId;
    if (!toolId) return null;
    return toolId === (this.shapeToolId(item, region) ?? 'installed') ? null : toolId;
  }

  /** Objects chamfered with this tool, with their width (keys: shape index). */
  chamfersOf(
    item: StagedArtwork,
    geometry: ArtworkGeometry,
    modes: readonly RegionMode[],
    toolId: string,
  ): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of geometry.regions) {
      const m = modes[r.index];
      if (!m || m === 'skip' || m === 'island') continue;
      const c = this.shapeChamfer(item, r);
      if (c?.toolId === toolId) out[String(r.index)] = c.widthMm;
    }
    return out;
  }

  /**
   * The tools the objects use (Estlcam: tool per object): each tool is one job, because a job
   * runs with one tool (ADR-0005). `installed` stands for the drawing's tool when it has none.
   */
  toolsUsed(
    item: StagedArtwork,
    geometry: ArtworkGeometry,
    modes: readonly RegionMode[],
  ): string[] {
    const ids = new Set<string>();
    for (const r of geometry.regions) {
      const m = modes[r.index];
      if (!m || m === 'skip' || m === 'island') continue;
      ids.add(this.shapeToolId(item, r) ?? 'installed');
    }
    if (this.engravedLines(item, geometry) > 0) ids.add(item.toolId ?? 'installed');
    // A chamfer is cut with its own tool, after the objects of the other tools (Estlcam Fase).
    for (const r of geometry.regions) {
      const m = modes[r.index];
      if (!m || m === 'skip' || m === 'island') continue;
      const c = this.shapeChamfer(item, r);
      if (c?.toolId) ids.add(c.toolId);
      const f = this.shapeFinishTool(item, r, m);
      if (f) ids.add(f);
    }
    // Pockets with a pocketing tool are cleared at the very start (Estlcam), so its job goes first.
    const pocketing = geometry.regions
      .map((r) => this.shapePocketTool(item, r, modes[r.index]))
      .filter((t): t is string => t !== null);
    if (pocketing.length) return [...new Set([...pocketing, ...ids])];
    return [...ids];
  }

  /** The tools of the drawing and whether each cuts something through (for the program order). */
  programTools(item: StagedArtwork, stock: Workpiece, tool: ArtworkTool) {
    const { geometry, modes } = this.analyze(item, stock, tool);
    return this.toolsUsed(item, geometry, modes).map((toolId) => ({
      toolId,
      // A finishing tool of a part cuts through too, after the roughing (the order of toolsUsed).
      through: geometry.regions.some(
        (r) =>
          THROUGH_MODES.includes(modes[r.index]!) &&
          ((this.shapeToolId(item, r) ?? 'installed') === toolId ||
            this.shapeFinishTool(item, r, modes[r.index]) === toolId),
      ),
      thread: geometry.regions.some(
        (r) => modes[r.index] === 'thread' && (this.shapeToolId(item, r) ?? 'installed') === toolId,
      ),
    }));
  }

  /** Only the objects of one tool; the others are skipped (islands stay). */
  toolModes(
    item: StagedArtwork,
    geometry: ArtworkGeometry,
    modes: readonly RegionMode[],
    toolId: string,
  ): RegionMode[] {
    return modes.map((m, i) =>
      m === 'island' ||
      (this.shapeToolId(item, geometry.regions[i]!) ?? 'installed') === toolId ||
      this.shapeChamfer(item, geometry.regions[i]!)?.toolId === toolId ||
      this.shapeFinishTool(item, geometry.regions[i]!, m) === toolId ||
      this.shapePocketTool(item, geometry.regions[i]!, m) === toolId
        ? m
        : 'skip',
    );
  }

  groupModes(modes: readonly RegionMode[], group: ToolGroup): RegionMode[] {
    // Islands stay in both jobs: they keep pockets of either tool from clearing them.
    return modes.map((m) =>
      m === 'island' || (m === 'vcarve') === (group === 'vcarve') ? m : 'skip',
    );
  }

  /**
   * Which kinds of tool the shape modes need (CAM-10). One job runs with one tool, because guided
   * tool changes are not available yet (ADR-0005): a drawing that needs both is cut as two jobs,
   * the other group set to skip each time.
   */
  toolPlan(modes: readonly RegionMode[], tool: ArtworkTool) {
    const vbit = modes.filter((m) => m === 'vcarve').length;
    const flat = modes.filter((m) => m !== 'vcarve' && m !== 'skip' && m !== 'island').length;
    return {
      installed: isVbit(tool) ? ('v-bit' as const) : ('flat' as const),
      vbitShapes: vbit,
      flatShapes: flat,
      needsTwoTools: vbit > 0 && flat > 0,
    };
  }

  /** Shapes cut through the stock, in cutting order (the chosen order first, then by index). */
  partOrder(item: StagedArtwork, modes: readonly RegionMode[]): number[] {
    const through = (i: number) => ['part', 'part-open', 'cutout'].includes(modes[i] ?? '');
    const listed = (item.partOrder ?? []).filter(through);
    const rest = modes.map((_, i) => i).filter((i) => through(i) && !listed.includes(i));
    return [...listed, ...rest];
  }

  /**
   * Bounds [x0, y0, x1, y1] of what the job cuts: shapes with an operation and engraved open
   * lines (Estlcam centres on its objects, not on the whole drawing). Null when nothing is cut.
   */
  cutBounds(
    item: StagedArtwork,
    geometry: ArtworkGeometry,
    modes: readonly RegionMode[],
  ): [number, number, number, number] | null {
    const skip = new Set(item.skipLines ?? []);
    const xs: number[] = [];
    const ys: number[] = [];
    for (const r of geometry.regions) {
      if ((modes[r.index] ?? 'skip') === 'skip') continue;
      xs.push(r.minX, r.maxX);
      ys.push(r.minY, r.maxY);
    }
    geometry.lines.forEach((line, i) => {
      if (skip.has(i)) return;
      for (const [x, y] of line) {
        xs.push(x);
        ys.push(y);
      }
    });
    if (!xs.length) return null;
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  /** Front-left corner of the workpiece in drawing coordinates, for the current drawing. */
  stockCorner(item: StagedArtwork, stock: Workpiece, tool: ArtworkTool): [number, number] {
    const { width, geometry, analysis, modes } = this.analyze(item, stock, tool);
    return this.stockAt(
      item,
      stock,
      width,
      analysis.heightMm,
      this.cutBounds(item, geometry, modes),
    );
  }

  /** Front-left corner of the workpiece: pinned, or what is cut centred on it. */
  private stockAt(
    item: StagedArtwork,
    stock: Workpiece,
    width: number,
    height: number,
    cut: [number, number, number, number] | null,
  ): [number, number] {
    if (item.stockAtMm) return item.stockAtMm;
    const [x0, y0, x1, y1] = cut ?? [0, 0, width, height];
    return [x0 - (stock.widthMm - (x1 - x0)) / 2, y0 - (stock.depthMm - (y1 - y0)) / 2];
  }

  /** The job's X0 Y0 in drawing coordinates (origin bottom-left, Y up). */
  private zeroInDrawing(
    item: StagedArtwork,
    stock: Workpiece,
    width: number,
    height: number,
    cut: [number, number, number, number] | null = null,
  ): [number, number] {
    switch (item.origin ?? 'stock') {
      case 'stock-centre': {
        const [sx, sy] = this.stockAt(item, stock, width, height, cut);
        return [sx + stock.widthMm / 2, sy + stock.depthMm / 2];
      }
      case 'front-left':
        return [0, 0];
      case 'centre':
        return [width / 2, height / 2];
      case 'point':
        return item.originPoint ?? [0, 0];
      case 'stock':
        return this.stockAt(item, stock, width, height, cut);
    }
  }

  /** Public view of an artwork for the workspace and the agent. */
  describe(
    item: StagedArtwork,
    stock: Workpiece,
    tool: ArtworkTool,
    includeGeometry: boolean,
    /** Diameter of a library tool by id, for objects with their own tool. */
    toolDiameter: (toolId: string) => number | null = () => null,
  ) {
    const { width, geometry, placed, analysis, modes } = this.analyze(item, stock, tool);
    const depth = this.depth(item, analysis, tool);
    const suggested = this.suggested(item, analysis, tool, geometry);
    const ownDepths = this.shapeDepths(item);
    const ownTabs = this.shapeTabs(item);
    const jobTabs = this.tabs(item);
    const sb = stock.spoilboard ?? null;
    const throughDepth = sb
      ? stock.thicknessMm + Math.min(item.overcutMm ?? DEFAULT_OVERCUT_MM, sb.cutThroughAllowanceMm)
      : null;
    const missing = new Set(this.missingDepth(item, geometry, modes, depth));
    /** The depth and tabs one object gets, and where its depth comes from. */
    const bareShapes = new Set(this.outerOnly(item, geometry));
    /**
     * Estlcam complains at once when a circular pocket is smaller than its tool; the page and the
     * agent show this before the job is made, where the CAM would refuse it.
     */
    const toolWarning = (index: number, mode: RegionMode, toolId: string | null) => {
      if (mode !== 'circle-pocket') return {};
      const diameter = toolId ? toolDiameter(toolId) : tool.diameterMm;
      const outer = placed.regions[index]?.loops[0];
      if (!diameter || !outer) return {};
      const xs = outer.map((p) => p[0]);
      const ys = outer.map((p) => p[1]);
      const size = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      if (size >= diameter - 1e-6) return {};
      return {
        warning: `The ${r2(diameter)} mm tool is bigger than this ${r2(size)} mm circle: choose a thinner tool for it`,
      };
    };
    /** Estlcam: "has a chamfer but no suitable tool". */
    const chamferWarning = (region: { index: number; copyOf?: number }, mode: RegionMode) => {
      const c = this.shapeChamfer(item, region);
      if (!c || mode === 'skip' || mode === 'island') return {};
      if (!c.toolId) {
        return { warning: 'This object has a chamfer but no chamfer tool: choose a V-bit for it' };
      }
      if (!CHAMFER_MODES.includes(mode)) {
        return { warning: 'Only parts, holes and pockets can be chamfered' };
      }
      return {};
    };
    const objectSettings = (index: number) => {
      const region = geometry.regions[index]!;
      const mode = modes[index]!;
      const own =
        ownDepths[index] ?? (region.copyOf !== undefined ? ownDepths[region.copyOf] : undefined);
      const through = THROUGH_MODES.includes(mode);
      const tabsOwn =
        ownTabs[index] ?? (region.copyOf !== undefined ? ownTabs[region.copyOf] : undefined);
      return {
        depthMm:
          mode === 'skip' || mode === 'island'
            ? null
            : through
              ? throughDepth === null
                ? null
                : r2(throughDepth)
              : (own ?? depth),
        depthSource:
          mode === 'skip' || mode === 'island'
            ? ('none' as const)
            : through
              ? ('through' as const)
              : missing.has(index)
                ? ('missing' as const)
                : own !== undefined
                  ? ('shape' as const)
                  : ('job' as const),
        ownDepthMm: own ?? null,
        /** Finishing allowance: the object's own (or its source's), else the job's. */
        finishMm:
          item.shapeSettings?.[String(index)]?.finishMm ??
          (region.copyOf !== undefined
            ? item.shapeSettings?.[String(region.copyOf)]?.finishMm
            : undefined) ??
          item.finishMm ??
          0,
        /** Machining order (Estlcam "Nr."); null = automatic. */
        order: item.shapeSettings?.[String(index)]?.order ?? null,
        /** Locked (Estlcam Sperren): left out of selection and edits, still cut. */
        locked: item.shapeSettings?.[String(index)]?.locked === true,
        /** Erased with the Drawing filter: not shown, not cut. */
        erased: item.shapeSettings?.[String(index)]?.erased === true,
        /** Where its cut starts below the stock top (Estlcam "Starttiefe"). */
        startDepthMm:
          item.shapeSettings?.[String(index)]?.startDepthMm ??
          (region.copyOf !== undefined
            ? item.shapeSettings?.[String(region.copyOf)]?.startDepthMm
            : undefined) ??
          0,
        /** How a pocket is cleared: linear, parallel or peel (Estlcam). */
        pocketing:
          item.shapeSettings?.[String(index)]?.pocketing ??
          (region.copyOf !== undefined
            ? item.shapeSettings?.[String(region.copyOf)]?.pocketing
            : undefined) ??
          'parallel',
        /** Thread variant: inside or outside, right- or left-hand (Estlcam). */
        thread:
          item.shapeSettings?.[String(index)]?.thread ??
          (region.copyOf !== undefined
            ? item.shapeSettings?.[String(region.copyOf)]?.thread
            : undefined) ??
          'inside-right',
        /** Chamfer width and its V-bit (Estlcam Fase); 0 = none. */
        chamferMm: this.shapeChamfer(item, region)?.widthMm ?? 0,
        chamferToolId: this.shapeChamfer(item, region)?.toolId ?? null,
        /** Tool of the finishing pass when another one than the object's (Estlcam). */
        finishToolId: item.shapeSettings?.[String(index)]?.finishToolId ?? null,
        /** Bigger tool that clears the pocket first (Estlcam Räumwerkzeug). */
        pocketToolId: item.shapeSettings?.[String(index)]?.pocketToolId ?? null,
        /** Engraving on the contour or beside it, right or left of its drawn direction. */
        side:
          item.shapeSettings?.[String(index)]?.side ??
          (region.copyOf !== undefined
            ? item.shapeSettings?.[String(region.copyOf)]?.side
            : undefined) ??
          'centre',
        /** false: cut along the outer outline only, the holes are left alone. */
        cutsHoles: !bareShapes.has(index),
        /** Its tool (own or the drawing's); null = the installed tool. */
        toolId: this.shapeToolId(item, region),
        ownToolId: item.shapeSettings?.[String(index)]?.toolId ?? null,
        ...toolWarning(index, mode, this.shapeToolId(item, region)),
        ...chamferWarning(region, mode),
        ...(through ? { tabs: { ...jobTabs, ...(tabsOwn ?? {}) }, ownTabs: tabsOwn ?? null } : {}),
      };
    };
    return {
      artworkId: item.id,
      name: item.name,
      jobId: item.jobId,
      /** The tool this drawing is planned for; null = the installed tool. */
      toolId: item.toolId ?? null,
      /**
       * The tools the objects use ("installed" = the installed tool). More than one: one job per
       * tool (create_engraving_job toolId), run one after the other with a tool change between.
       */
      tools: this.toolsUsed(item, geometry, modes),
      /** Where X0 Y0 comes from: the workpiece (corner or centre) or the drawing. */
      origin: item.origin ?? 'stock',
      /** Front-left corner of the workpiece in drawing coordinates (the white area). */
      stockAtMm: this.stockAt(
        item,
        stock,
        width,
        analysis.heightMm,
        this.cutBounds(item, geometry, modes),
      ).map(r2),
      /** false: the workpiece is centred on what is cut and follows it until objects move. */
      stockPinned: Boolean(item.stockAtMm),
      /** The job's X0 Y0 in drawing coordinates. */
      zeroMm: this.zeroInDrawing(
        item,
        stock,
        width,
        analysis.heightMm,
        this.cutBounds(item, geometry, modes),
      ).map(r2),
      /** Where the drawing's origin lies in work coordinates. */
      originMm: this.zeroInDrawing(
        item,
        stock,
        width,
        analysis.heightMm,
        this.cutBounds(item, geometry, modes),
      ).map((v) => r2(-v)),
      source: item.source ?? 'image',
      /** Cutting through: tabs and how far into the spoilboard. */
      tabs: this.tabs(item),
      overcutMm: item.overcutMm ?? DEFAULT_OVERCUT_MM,
      finishMm: item.finishMm ?? 0,
      direction: item.direction ?? 'climb',
      rampMm: item.rampMm ?? 0,
      rampAngleDeg: item.rampAngleDeg ?? 0,
      /** Angle correction of the job about `rotationCenterMm` (degrees, counter-clockwise positive). */
      rotationDeg: item.rotationDeg ?? 0,
      /** Pivot of the angle correction, work coordinates (mm). */
      rotationCenterMm: item.rotationCenterMm ?? [0, 0],
      arcs: item.arcs ?? true,
      leadInMm: item.leadInMm ?? 0,
      startPoints: item.startPoints ?? {},
      leadPoints: item.leadPoints ?? {},
      partOrder: this.partOrder(item, modes),
      tabPoints: item.tabPoints ?? {},
      cornerOvercuts: item.cornerOvercuts ?? {},
      groups: (item.groups ?? []).filter((g) => g.every((i) => i < placed.regions.length)),
      /**
       * Where every tab sits (hand-placed and evenly spaced): its centre on the tool path of the
       * held contour, in drawing coordinates. Always included: small, and the drawing keeps
       * its loops between updates but must show the new tabs.
       */
      tabMarks: artworkTabMarks(geometry, {
        tool,
        modes,
        defaultMode: this.defaultMode(tool, item),
        tabs: this.tabs(item),
        regionTabs: ownTabs,
        tabPoints: (item.tabPoints ?? {}) as Record<number, [number, number][]>,
        startPoints: (item.startPoints ?? {}) as Record<number, [number, number][]>,
      }).map((t) => ({
        region: t.region,
        x: r2(t.x),
        y: r2(t.y),
        path: t.path.map(([x, y]) => [r2(x), r2(y)] as [number, number]),
      })),
      copies: item.copies ?? [],
      texts: item.texts ?? [],
      drawnLines: item.drawnLines ?? [],
      layout: item.layout ?? {},
      toolPlan: this.toolPlan(modes, tool),
      groupJobs: item.groupJobs ?? {},
      /** Job overrides; null = the tool and material setting. */
      depthPerPassMm: item.depthPerPassMm ?? null,
      feedRateMmPerMin: item.feedRateMmPerMin ?? null,
      plungeRateMmPerMin: item.plungeRateMmPerMin ?? null,
      stepoverPercent: item.stepoverPercent ?? null,
      /** Travel height of this job (Estlcam "Sicherheitshöhe"); null = the machine profile. */
      safeZMm: item.safeZMm ?? null,
      /** Only while some engraving object has no depth (neither its own nor the job's). */
      depthRequired:
        missing.size > 0 || (depth === null && this.linesWithoutDepth(item, geometry) > 0),
      /** Object settings by shape index (own depth, own tabs). */
      shapeSettings: item.shapeSettings ?? {},
      widthMm: r2(width),
      heightMm: r2(analysis.heightMm),
      maxWidthMm: Math.floor(this.maxWidth(item, stock, tool)),
      depthMm: depth,
      depthChosen: item.depthMm !== null,
      suggestedDepthMm: analysis.suggestedDepthMm,
      tool,
      defaultMode: this.defaultMode(tool, item),
      recommendations: analysis.recommendations,
      /** DXF layers with their shape counts (empty without layers). */
      layers: [
        ...geometry.regions.reduce((m, r) => {
          if (r.layer !== null) m.set(r.layer, (m.get(r.layer) ?? 0) + 1);
          return m;
        }, new Map<string, number>()),
      ].map(([name, shapes]) => ({ name, shapes })),
      shapes: analysis.regions.map((r) => ({
        index: r.index,
        /** The operator's name if given, else the drawing's description. */
        label: item.shapeSettings?.[String(r.index)]?.name ?? r.label,
        name: item.shapeSettings?.[String(r.index)]?.name ?? null,
        mode: modes[r.index]!,
        suggestedMode: suggested[r.index]!,
        strokeWidthMm: r2(r.strokeWidthMm),
        maxWidthMm: r2(r.maxWidthMm),
        minGapMm: r.minGapMm === null ? null : r2(r.minGapMm),
        pocketLossPercent: Math.round(r.pocketLoss * 100),
        vcarveFullDepthMm: r.vcarveFullDepthMm === null ? null : r2(r.vcarveFullDepthMm),
        holes: placed.regions[r.index]!.loops.length - 1,
        /**
         * Each hole as [centre x, centre y, width, height] in drawing mm, in loop order (loop 1
         * is the first): copies {shape, loop} cut one of them as an object of its own.
         */
        holeBoxes: placed.regions[r.index]!.loops.slice(1).map((loop) => {
          const xs = loop.map((p) => p[0]);
          const ys = loop.map((p) => p[1]);
          const [x0, x1, y0, y1] = [
            Math.min(...xs),
            Math.max(...xs),
            Math.min(...ys),
            Math.max(...ys),
          ];
          return [r2((x0 + x1) / 2), r2((y0 + y1) / 2), r2(x1 - x0), r2(y1 - y0)];
        }),
        notes: r.notes,
        layer: geometry.regions[r.index]!.layer,
        ...objectSettings(r.index),
        ...(includeGeometry
          ? {
              bounds: [r2(r.minX), r2(r.minY), r2(r.maxX), r2(r.maxY)],
              /** The centre a placement turns the shape about (its centre before placement). */
              pivot: (
                geometry.regions[r.index]!.pivot ?? [(r.minX + r.maxX) / 2, (r.minY + r.maxY) / 2]
              ).map(r2),
              loops: placed.regions[r.index]!.loops.map((loop) =>
                loop.map(([x, y]) => [r2(x), r2(y)]),
              ),
            }
          : {}),
      })),
      /**
       * Open lines of the drawing (mm). With the shape loops they are what a manual contour
       * follows on the CAM page.
       */
      /**
       * Open lines of the drawing: index, whether it is engraved (at the job depth) and its
       * bounds [x0, y0, x1, y1] in drawing mm. lineModes switches single lines.
       */
      openLines: geometry.lines.map((line, index) => {
        const own = this.drawingLines(item);
        const textOf = (i: number) => {
          let k = own;
          for (const [t, entry] of (item.texts ?? []).entries()) {
            k += textStrokes(entry, this.baseLines(item)).length;
            if (i < k) return t;
          }
          return -1;
        };
        const xs = line.map((p) => p[0]);
        const ys = line.map((p) => p[1]);
        return {
          index,
          mode: (item.skipLines ?? []).includes(index) ? ('skip' as const) : ('outline' as const),
          depthMm: item.lineDepths?.[String(index)] ?? null,
          start: item.lineStarts?.[String(index)] ?? null,
          side: item.lineSides?.[String(index)] ?? 'centre',
          order: item.lineOrders?.[String(index)] ?? null,
          locked: (item.lineLocks ?? []).includes(index),
          erased: item.erasedLines?.[String(index)] !== undefined,
          ...(index >= own ? { fromText: textOf(index) } : {}),
          ...(index < own && index >= own - (item.drawnLines?.length ?? 0)
            ? { fromHand: index - (own - (item.drawnLines?.length ?? 0)) }
            : {}),
          bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(r2),
        };
      }),
      ...(includeGeometry
        ? { lines: geometry.lines.map((line) => line.map(([x, y]) => [r2(x), r2(y)])) }
        : {}),
    };
  }

  /** Machining spec for the artwork job. */
  spec(
    item: StagedArtwork,
    stock: Workpiece,
    tool: ToolRecord,
    cutting: MachiningSpecInput['cutting'],
    stepoverPercent?: number,
    group?: ToolGroup,
    /** Only the objects of this tool (a drawing with a tool per object: one job per tool). */
    forTool?: string,
    /**
     * The stepover was set on purpose (for the job or the tool, not a default or preset): with a V-bit
     * it also spaces the passes on the flat floor of V-carves (Estlcam Räumzustellung).
     */
    ownStepover = false,
    /** Diameter of a library tool (for the pocketing tool of a pocket). */
    diameterOf: (toolId: string) => number | null = () => null,
  ): MachiningSpecInput {
    const at = artworkTool(tool);
    const analyzed = this.analyze(item, stock, at);
    const { width, analysis } = analyzed;
    const modes = forTool
      ? this.toolModes(item, analyzed.geometry, analyzed.modes, forTool)
      : group
        ? this.groupModes(analyzed.modes, group)
        : analyzed.modes;
    // Open lines belong to the drawing's tool.
    const linesHere = !forTool || forTool === (item.toolId ?? 'installed');
    // Objects this job only chamfers: their own cut is in the job of their tool.
    const chamfers = forTool ? this.chamfersOf(item, analyzed.geometry, modes, forTool) : {};
    const chamferOnly = Object.keys(chamfers)
      .map(Number)
      .filter(
        (i) => (this.shapeToolId(item, analyzed.geometry.regions[i]!) ?? 'installed') !== forTool,
      );
    // A finishing tool of its own: this job roughs those objects, or only finishes them.
    const finishElsewhere: number[] = [];
    const finishOnly: number[] = [];
    if (forTool) {
      for (const r of analyzed.geometry.regions) {
        const f = this.shapeFinishTool(item, r, modes[r.index]);
        if (!f) continue;
        const own = (this.shapeToolId(item, r) ?? 'installed') === forTool;
        if (own && f !== forTool) finishElsewhere.push(r.index);
        else if (!own && f === forTool && !chamferOnly.includes(r.index)) finishOnly.push(r.index);
      }
    }
    // A pocketing tool clears first; the object tool cuts only what it left.
    const pocketOnly: number[] = [];
    const restAfterMm: Record<string, number> = {};
    if (forTool) {
      for (const r of analyzed.geometry.regions) {
        const big = this.shapePocketTool(item, r, modes[r.index]);
        if (!big) continue;
        const own = (this.shapeToolId(item, r) ?? 'installed') === forTool;
        if (big === forTool && !own) pocketOnly.push(r.index);
        else if (own) {
          const d = diameterOf(big);
          if (d && d > tool.diameterMm) restAfterMm[String(r.index)] = d;
        }
      }
    }
    // X0 Y0 on the drawing: the CAM places the drawing centre at (centre − zero). The bounds
    // come from all objects, so the jobs of a drawing cut with two tools share one zero.
    const [zx, zy] = this.zeroInDrawing(
      item,
      stock,
      width,
      analysis.heightMm,
      this.cutBounds(item, analyzed.geometry, analyzed.modes),
    );
    const placement = {
      anchor: 'point' as const,
      xMm: width / 2 - zx,
      yMm: analysis.heightMm / 2 - zy,
    };
    const origin = item.origin ?? 'stock';
    const onDrawing = origin !== 'stock';
    // Where the workpiece lies in work coordinates: the CAM and the validation check its outline
    // for every zero point, not only at the workpiece corner.
    const [sx, sy] = this.stockAt(
      item,
      stock,
      width,
      analysis.heightMm,
      this.cutBounds(item, analyzed.geometry, analyzed.modes),
    );
    const stockCornerMm: [number, number] = [r2(sx - zx), r2(sy - zy)];
    // The job depth applies to engraving objects without their own; parts go through the stock.
    const lines = linesHere ? this.linesWithoutDepth(item, analyzed.geometry) : 0;
    const jobDepth = this.needsDepth(modes, lines) ? this.depth(item, analysis, at) : 1;
    if (lines > 0 && jobDepth === null) {
      throw new ArtworkError(
        'DEPTH_REQUIRED',
        `The drawing has ${lines} open line(s) to engrave: choose the job depth for them, or leave them out (lineModes skip). Ask the operator.`,
      );
    }
    const missing = this.missingDepth(item, analyzed.geometry, modes, jobDepth);
    if (missing.length > 0) {
      throw new ArtworkError(
        'DEPTH_REQUIRED',
        `Choose a depth for the job or for shape(s) ${missing.map((i) => i + 1).join(', ')} first (ask the operator).`,
      );
    }
    // Every engraving object has its own depth: the job depth is only a placeholder.
    const depth = jobDepth ?? 1;
    return {
      version: 1,
      name: forTool
        ? `${item.name} · ${tool.name}`
        : group
          ? `${item.name} · ${GROUP_LABEL[group]}`
          : item.name,
      stock,
      rotationDeg: item.rotationDeg ?? 0,
      rotationCenterMm: item.rotationCenterMm ?? [0, 0],
      tool: { id: tool.id, name: tool.name, ...at },
      cutting: {
        ...cutting,
        direction: item.direction ?? 'climb',
        rampMm: item.rampMm ?? 0,
        rampAngleDeg: item.rampAngleDeg ?? 0,
        arcs: item.arcs ?? true,
        leadInMm: item.leadInMm ?? 0,
      },
      operations: [
        {
          type: 'engrave-artwork',
          svg: item.svg,
          widthMm: width,
          depthMm: depth,
          regionModes: modes,
          defaultMode: this.defaultMode(at, item),
          tabs: this.tabs(item),
          regionDepthMm: Object.fromEntries(
            Object.entries(this.shapeDepths(item)).map(([k, v]) => [k, v]),
          ),
          regionTabs: Object.fromEntries(
            Object.entries(this.shapeTabs(item)).map(([k, v]) => [k, v]),
          ),
          ...(stepoverPercent ? { stepoverPercent } : {}),
          ...(ownStepover && stepoverPercent && isVbit(at)
            ? { vcarveFloorStepMm: (tool.diameterMm * stepoverPercent) / 100 }
            : {}),
          overcutMm: item.overcutMm ?? DEFAULT_OVERCUT_MM,
          finishMm: item.finishMm ?? 0,
          regionFinishMm: this.shapeFinish(item),
          regionStartDepthMm: this.shapeStartDepths(item),
          objectOrder: this.objectOrder(item),
          regionPocketing: this.shapePocketing(item),
          regionSide: this.shapeSides(item),
          regionChamferMm: chamfers,
          chamferOnly,
          finishElsewhere,
          finishOnly,
          pocketOnly,
          restAfterMm,
          regionThread: this.shapeThreads(item),
          outerOnly: this.outerOnly(item, analyzed.geometry),
          skipLines: linesHere ? (item.skipLines ?? []) : analyzed.geometry.lines.map((_, i) => i),
          lineDepthMm: item.lineDepths ?? {},
          lineStarts: item.lineStarts ?? {},
          lineSides: item.lineSides ?? {},
          partOrder: this.partOrder(item, modes),
          tabPoints: item.tabPoints ?? {},
          cornerOvercuts: item.cornerOvercuts ?? {},
          startPoints: item.startPoints ?? {},
          leadPoints: item.leadPoints ?? {},
          copies: item.copies ?? [],
          texts: item.texts ?? [],
          drawnLines: item.drawnLines ?? [],
          layout: item.layout ?? {},
          placement,
          ...(onDrawing ? { zeroOnDrawing: true, stockCornerMm } : {}),
        },
      ],
    };
  }
}

/**
 * Groups as stored: each object in one group at most (a later group takes it over), no group
 * with fewer than two objects, members in order.
 */
export function normalGroups(groups: readonly (readonly number[])[]): number[][] | null {
  const owner = new Map<number, number>();
  groups.forEach((g, k) => g.forEach((i) => owner.set(i, k)));
  const out = groups
    .map((g, k) => [...new Set(g)].filter((i) => owner.get(i) === k).sort((a, b) => a - b))
    .filter((g) => g.length >= 2);
  return out.length ? out : null;
}
