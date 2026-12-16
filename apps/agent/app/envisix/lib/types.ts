import type { Material, MaterialSetting, ProbeProfile } from '@envisix/shared';

export type { Material, MaterialSetting } from '@envisix/shared';
// UI-side view types mirroring the server's JSON (kept loose on purpose: the server validates).
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MachineStatus {
  activeState: string;
  subState?: number;
  mpos: Vec3;
  wco: Vec3;
  feedRate: number;
  spindleSpeed: number;
  overrides: { feed: number; rapid: number; spindle: number };
  pins: { limitX: boolean; limitY: boolean; limitZ: boolean; probe: boolean };
}

export interface MachineSnapshot {
  /** Feed override in percent as the server knows it (commanded last, or reported once settled). */
  feedOverridePercent?: number;
  state: string;
  flags: { xyHomed: boolean; zReferenced: boolean; workOffsetValid: boolean; statusFresh: boolean };
  ready: boolean;
  notReadyReasons: string[];
  status: MachineStatus | null;
  alarm: { code: number; message: string } | null;
  lastError: { code: number; message: string } | null;
  adapter: { kind: 'simulation' | 'grbl'; description: string };
  installedToolId: string | null;
  program: {
    totalLines: number;
    completedLines: number;
    currentLine: number | null;
    approvalId: string;
  } | null;
  armed?: boolean;
}

export interface Tool {
  id: string;
  name: string;
  type: string;
  diameterMm: number;
  feedRateMmPerMin: number | null;
  plungeRateMmPerMin: number | null;
  depthPerPassMm: number | null;
  flutes?: number | null;
  /** V-bit included angle (adjustable bits: the current setting). */
  angleDeg?: number | null;
  tipDiameterMm?: number | null;
  /** Thread mill: thread pitch and major diameter of the inside thread. */
  pitchMm?: number | null;
  threadDiameterMm?: number | null;
  stepoverPercent?: number | null;
  /** Recommended spindle speed (note only). */
  spindleRpm?: number | null;
  notes?: string | null;
  /** Cutting data per material; empty values fall back to the tool defaults. */
  materials?: MaterialSetting[] | null;
}

export interface Spoilboard {
  thicknessMm: number;
  /** How far cuts may go below the stock bottom into the spoilboard (operator setting). */
  cutThroughAllowanceMm: number;
}

export interface Workpiece {
  widthMm: number;
  depthMm: number;
  thicknessMm: number;
  material: string;
  /** Spoilboard (Opferplatte) under the workpiece; absent/null = none. */
  spoilboard?: Spoilboard | null;
}

export interface WorkspaceState {
  workpiece: Workpiece;
  tools: Tool[];
  installedTool: Tool | null;
  /** Effective Z offset of the active probe. */
  touchPlateThicknessMm: number | null;
  probes?: ProbeProfile[];
  activeProbeId?: string | null;
  /** The material library (editable under Tools → Materials). */
  materials?: Material[];
  /** The usual X/Y work zero as machine coordinates, restored after homing. */
  savedZero?: { x: number; y: number; savedAt: string } | null;
}

export interface SimState {
  speed: string;
  virtualTimeMs: number;
  physicalTip: Vec3;
  physicalToMachineOffset: Vec3 | null;
  tableZ: number;
  spoilboard?: Spoilboard | null;
  /** Top of the spoilboard (or the table without one). */
  bedZ?: number;
  tool: { diameterMm: number; lengthOffsetMm: number };
  touchPlate: { thicknessMm: number } | null;
  stock: {
    origin: Vec3;
    size: Vec3;
    material: string;
    revision: number;
    resolutionMm: number;
    cols: number;
    rows: number;
  } | null;
  warnings: { kind: string; message: string; line: number | null }[];
}

export interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  line?: number;
}

export interface JobSummary {
  id: string;
  name: string;
  source: string;
  updatedAt: string;
  currentRevision: {
    id: string;
    revision: number;
    lineCount: number;
    createdBy: { kind: string };
  } | null;
  lastValidation: { ok: boolean; errors: number; warnings: number } | null;
  lastExecution: Execution | null;
}

export interface Execution {
  id: string;
  jobId: string;
  /** The job revision being run (its preview is the path that gets coloured as executed). */
  revisionId: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  totalLines: number;
  completedLines: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface Approval {
  id: string;
  jobId: string;
  jobName: string;
  revisionId: string;
  revision: number;
  status: string;
  requestedBy: { kind: string; id: string };
  requestedAt: string;
  reason: string | null;
  validationOk: boolean;
  warnings: string[];
}

export interface Preview {
  revisionId: string;
  jobId: string;
  segmentStride: number;
  segments: number[];
  /** Tab centres of parts and cut-outs (work coordinates) and the Z of their top. */
  tabs?: { x: number; y: number; topZ: number }[];
  report: {
    ok: boolean;
    diagnostics: Diagnostic[];
    workBounds: { min: Vec3; max: Vec3 } | null;
    cutBounds: { min: Vec3; max: Vec3 } | null;
    stats: {
      lines: number;
      segments: number;
      feedLengthMm: number;
      rapidLengthMm: number;
      estimatedSeconds: number;
    };
  };
}

/** One object in the side view: how deep its G-code cuts and what holds it. */
export interface SideViewObject {
  /** `s<shape>` or `l<open line>`. */
  key: string;
  label: string;
  depthMm: number;
  through: boolean;
  tabs: number;
  tabTopDepthMm: number | null;
  lines?: [number, number][];
}

/** get_side_view: the drawing's G-code per tool, made now (Estlcam Seitenansicht). */
export interface SideView {
  stock: { widthMm: number; depthMm: number; thicknessMm: number; xMm: number; yMm: number };
  spoilboard: { thicknessMm: number; cutThroughAllowanceMm: number } | null;
  safeZMm: number;
  maxDepthMm: number;
  deepestObject: { key: string; label: string } | null;
  throughStock: boolean;
  /** Machining time of all tools' programs. */
  estimatedSeconds?: number;
  tools: {
    toolId: string;
    name: string;
    type: string;
    diameterMm: number;
    angleDeg?: number;
    ok: boolean;
    error?: string;
    depthMm: number;
    objects: SideViewObject[];
    tabs: { x: number; y: number; topZ: number }[];
    lines: number;
    estimatedSeconds?: number;
    segmentStride?: number;
    segments?: number[];
  }[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  toolCalls?: { name: string; ok: boolean; input: unknown; result: unknown }[];
}

export interface ProfileView {
  id: string;
  name: string;
  axes: Record<
    'X' | 'Y' | 'Z',
    {
      travelMm: number;
      maxRateMmPerMin: number;
      limitSwitch: boolean;
      homing: { enabled: boolean; direction: 'positive' | 'negative' };
    }
  >;
  homing: { enabled: boolean; corner?: string; pullOffMm: number };
  probe: { available: boolean };
  spindle: { control: 'manual' | 'grbl'; maxRpm: number };
  safety: { zEnvelopeTrusted: boolean; defaultSafeZMm: number };
}

export interface ServerState {
  mode: 'simulation' | 'hardware';
  live: { available: boolean; serialPort: string | null };
  armed: boolean;
  machine: MachineSnapshot;
  workspace: WorkspaceState;
  simulation: SimState | null;
  ui: { tab: string | null; jobId: string | null };
  agent: { url: string | null };
  execution: Execution | null;
  profile: ProfileView;
}

export interface HeightmapPayload {
  cols: number;
  rows: number;
  resolutionMm: number;
  origin: Vec3;
  size: Vec3;
  revision: number;
  depthScaleMm: number;
  data: string;
}
