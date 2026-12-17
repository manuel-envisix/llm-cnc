/** Pocketing strategies (POCKET_STRATEGIES of @envisix/cam, Estlcam's list). */
export type PocketStrategy =
  | 'linear'
  | 'linear-0'
  | 'linear-90'
  | 'linear-45'
  | 'linear-m45'
  | 'parallel'
  | 'peel'
  | 'peel-inside'
  | 'peel-outside'
  | 'halfpipe';

export type Mode =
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
/** Modes that cut through the stock (need a spoilboard). */
export const THROUGH: readonly Mode[] = ['part', 'part-open', 'cutout'];
export const ENGRAVE_MODES: readonly Mode[] = [
  'outline',
  'pocket',
  'vcarve',
  'drill',
  'circle-pocket',
  'thread',
  'skip',
];
export const ALL_MODES: readonly Mode[] = [
  'part',
  'part-open',
  'cutout',
  ...ENGRAVE_MODES,
  'island',
];

export interface Tabs {
  count: number;
  widthMm: number;
  heightMm: number;
  /** Rounded tabs: the tool rises and falls along a curve over the tab. */
  round?: boolean;
  /** Inverted (Estlcam): cut only where the tabs were, leave tabs where it cut. */
  inverted?: boolean;
}

/** An added shape: a copy of a drawing shape, or a contour drawn on the CAM page. */
export type AddedShape =
  | number
  | { points: [number, number][]; layer?: string | null }
  | { shape: number; loop: number };

export interface Shape {
  index: number;
  label: string;
  mode: Mode;
  suggestedMode: Mode;
  layer: string | null;
  strokeWidthMm: number;
  maxWidthMm: number;
  minGapMm: number | null;
  pocketLossPercent: number;
  vcarveFullDepthMm: number | null;
  holes: number;
  notes: string[];
  bounds: [number, number, number, number];
  loops: [number, number][][];
  /** The centre a placement turns the shape about (its centre before placement). */
  pivot?: [number, number];
  /** Depth this object is cut to (through modes: stock plus overcut); null when not cut. */
  depthMm?: number | null;
  /** Where the depth comes from: its own value, the job, the stock (through) or nowhere yet. */
  depthSource?: 'none' | 'through' | 'missing' | 'shape' | 'job';
  /** The object's own depth (or the one of the shape it was copied from); null = job depth. */
  ownDepthMm?: number | null;
  /** Through modes: the tabs this part gets and its own overrides. */
  tabs?: Tabs;
  ownTabs?: Partial<Tabs> | null;
  /** Finishing allowance this object gets (its own or the job's). */
  finishMm?: number;
  /** Where its cut starts below the stock top (Estlcam "Starttiefe"). */
  startDepthMm?: number;
  /** Machining order (Estlcam "Nr."): positive first, negative last; null = automatic. */
  order?: number | null;
  /** Locked (Estlcam Sperren): pale, left out of selection and edits, still cut. */
  locked?: boolean;
  /** Erased with the Drawing filter (Estlcam Delete): not shown, not cut. */
  erased?: boolean;
  /** The operator's name of the object; `label` shows it. */
  name?: string | null;
  /** false: only the outer outline is cut; its holes are left alone. */
  cutsHoles?: boolean;
  /** Its tool (own or the drawing's; null = installed) and its own choice. */
  toolId?: string | null;
  ownToolId?: string | null;
  /** How a pocket is cleared (Estlcam): lines across it, or offset rings. */
  pocketing?: PocketStrategy;
  /** Thread variant (Estlcam's four thread buttons). */
  thread?: ThreadKind;
  /** Engraving on the contour or right or left of it (Estlcam Gravur rechts, links). */
  side?: EngraveSide;
  /** Chamfer width (Estlcam Fase), 0 = none, and the V-bit that cuts it. */
  chamferMm?: number;
  chamferToolId?: string | null;
  /** Tool of the finishing pass when not the object's own (Estlcam). */
  finishToolId?: string | null;
  /** Bigger tool that clears a pocket first (Estlcam Räumwerkzeug). */
  pocketToolId?: string | null;
  /** A problem the job would refuse, shown at once (a circular pocket smaller than its tool). */
  warning?: string;
  /** Each hole as [centre x, centre y, width, height] in drawing mm. */
  holeBoxes?: [number, number, number, number][];
}

/** Per-object settings stored with the artwork (keys: shape index). */
export type ThreadKind = 'inside-right' | 'inside-left' | 'outside-right' | 'outside-left';
export type EngraveSide = 'centre' | 'right' | 'left';

export interface ShapeSettings {
  depthMm?: number;
  finishMm?: number;
  startDepthMm?: number;
  order?: number;
  holes?: boolean;
  toolId?: string;
  pocketing?: PocketStrategy;
  thread?: ThreadKind;
  side?: EngraveSide;
  chamferMm?: number;
  chamferToolId?: string;
  finishToolId?: string;
  pocketToolId?: string;
  tabs?: Partial<Tabs>;
}

export interface Artwork {
  artworkId: string;
  name: string;
  jobId: string | null;
  /** The tool the drawing is planned with; null = the installed tool. */
  toolId?: string | null;
  /** Tools the objects use ("installed" = the installed tool); one job per tool. */
  tools?: string[];
  widthMm: number;
  heightMm: number;
  maxWidthMm: number;
  depthMm: number | null;
  depthChosen: boolean;
  suggestedDepthMm: number;
  tool: { type: string; diameterMm: number; angleDeg?: number; tipDiameterMm?: number };
  defaultMode: Mode;
  recommendations: string[];
  shapes: Shape[];
  source: 'image' | 'dxf';
  originMm: [number, number];
  /** Where X0 Y0 lies: a workpiece corner or centre, or a point of the drawing. */
  origin?: 'stock' | 'stock-centre' | 'front-left' | 'centre' | 'point';
  /** Front-left corner of the workpiece in drawing coordinates. */
  stockAtMm?: [number, number] | null;
  /** True once the workpiece stays put; false while it follows what is cut, centred. */
  stockPinned?: boolean;
  /** The job's X0 Y0 in drawing coordinates. */
  zeroMm?: [number, number];
  tabs: Tabs;
  overcutMm: number;
  /** Finishing allowance of the job (0 = no finishing pass). */
  finishMm?: number;
  layers: { name: string; shapes: number }[];
  direction: 'as-drawn' | 'climb' | 'conventional';
  rampMm: number;
  /** Plunge angle of the ramp; above 0 it replaces the ramp length. */
  rampAngleDeg?: number;
  rotationDeg?: number;
  rotationCenterMm?: [number, number];
  arcs: boolean;
  leadInMm: number;
  startPoints: Record<string, [number, number][]>;
  /** Lead-in point per shape (Estlcam Anfahrpunkt). */
  leadPoints?: Record<string, [number, number][]>;
  partOrder: number[];
  /** Added shapes: a drawing shape index (a copy) or a drawn contour; shape N + k. */
  copies: AddedShape[];
  /** Open lines of the drawing (mm), for manual contours. */
  lines?: [number, number][][];
  /** Open lines: engraved at the job depth (outline) or left out (skip). */
  openLines?: {
    index: number;
    mode: 'outline' | 'skip';
    /** Own depth of the line; null = the job depth. */
    depthMm?: number | null;
    /** The end the line is cut from on every pass (Estlcam Startpunkt); null: back and forth. */
    start?: [number, number] | null;
    /** Where the tool runs: on the line, or right or left of it. */
    side?: EngraveSide;
    /** Machining order (Estlcam "Nr."); null = automatic. */
    order?: number | null;
    /** Locked (Estlcam Sperren): left out of selection. */
    locked?: boolean;
    /** Erased with the Drawing filter: not shown, not cut. */
    erased?: boolean;
    bounds: number[];
    fromText?: number;
  }[];
  /** Text in the stroke font, engraved as open lines. */
  texts?: ArtworkText[];
  /** Open lines drawn by hand (B-34). */
  drawnLines?: [number, number][][];
  groupJobs: Partial<Record<'vcarve' | 'through', string>>;
  toolPlan: {
    installed: 'v-bit' | 'flat';
    vbitShapes: number;
    flatShapes: number;
    needsTwoTools: boolean;
  };
  /** Placement per shape about its centre: mirror left to right, scale, turn, move. */
  layout: Record<
    string,
    { dxMm: number; dyMm: number; rotateDeg: number; mirror?: boolean; scale?: number }
  >;
  tabPoints: Record<string, [number, number][]>;
  /** Corner overcuts by shape: inside corners in drawing coordinates (Estlcam Freifräsen). */
  cornerOvercuts?: Record<string, [number, number][]>;
  /** Groups of objects (Estlcam Gruppieren). */
  groups?: number[][];
  /** Every tab (hand-placed and evenly spaced): centre on the tool path, drawing coordinates. */
  /** `path`: the bridge the tab keeps along the tool path, as long as the tab. */
  tabMarks?: { region: number; x: number; y: number; path?: [number, number][] }[];
  depthRequired: boolean;
  shapeSettings?: Record<string, ShapeSettings>;
  /** Job overrides; null = the tool and material setting. */
  depthPerPassMm?: number | null;
  feedRateMmPerMin?: number | null;
  plungeRateMmPerMin?: number | null;
  safeZMm?: number | null;
  stepoverPercent?: number | null;
}

export const MODE_LABEL: Record<Mode, string> = {
  outline: 'Outline',
  pocket: 'Pocket',
  vcarve: 'V-carve',
  skip: 'Skip',
  part: 'Part',
  'part-open': 'Part, holes as contour',
  cutout: 'Cut-out',
  drill: 'Drill',
  'circle-pocket': 'Circular pocket',
  thread: 'Thread',
  island: 'Island',
};
export const MODE_HINT: Record<Mode, string> = {
  outline: 'Tool centre follows the line',
  pocket: 'Inside cleared, exact edge',
  vcarve: 'V-bit, depth follows the width, sharp corners',
  skip: 'Not cut',
  part: 'Cut out through the stock: outside with tabs, holes milled out first (nothing comes loose)',
  'part-open': 'Cut out with tabs; holes only along their edge (faster, the waste falls out)',
  cutout: 'Removed from the stock: cut inside the edge, with tabs',
  drill: 'Round hole of the tool diameter at the centre of the shape, in pecks',
  'circle-pocket':
    'Round hole bigger than the tool, milled out completely on a helix; at the stock thickness it goes through',
  thread:
    'Inside thread at the centre of the tap hole, with a thread mill; pitch and size come from the tool',
  island: 'Not cut: stays standing inside the pocket around it',
};

/** Engraving fonts of update_artwork texts (FONT_IDS of @envisix/cam), all single-stroke. */
export const TEXT_FONTS = [
  ['stroke', 'Stroke Sans (capitals)'],
  ['sans', 'Sans'],
  ['tech', 'Technical'],
  ['script', 'Script'],
  ['serif', 'Serif'],
  ['gothic', 'Gothic'],
] as const;
export type TextFont = (typeof TEXT_FONTS)[number][0];

/** Text in an engraving font (update_artwork texts). */
export interface ArtworkText {
  text: string;
  heightMm: number;
  xMm?: number;
  yMm?: number;
  angleDeg?: number;
  line?: number;
  offsetMm?: number;
  font?: TextFont;
  italic?: boolean;
  /** Estlcam's alignment; missing: left for free text, centre along a line. */
  align?: 'left' | 'centre' | 'right' | 'justify';
  /** Along a line: from its end backwards (the end nearest the click). */
  reverse?: boolean;
}
