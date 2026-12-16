import type { Actor } from '@envisix/machine-core';
import type { Store, ToolRecord } from '@envisix/persistence';
import {
  PROBE_PRESETS,
  ProbeProfileSchema,
  type MachineProfile,
  type ProbeProfile,
  probeLayout,
  WorkpieceSchema,
  type Workpiece,
  ToolSchema,
  type ToolInput,
  cuttingData,
  presetMaterials,
  DEFAULT_MATERIALS,
  MaterialSchema,
  normalizeMaterial,
  type Material,
} from '@envisix/shared';
import { z } from 'zod';
import type { SimProbe, StockPlacement } from '@envisix/simulator';
import { stockPlacementFor, SYSTEM_ACTOR, type MachineRuntime } from '../runtime.ts';
import type { EventHub } from './events.ts';

export { WorkpieceSchema, type Workpiece } from '@envisix/shared';

/** The tool schema lives in @envisix/shared (also used by the action contract). */
export const ToolInputSchema = ToolSchema;

const DEFAULT_WORKPIECE: Workpiece = {
  widthMm: 235,
  depthMm: 145,
  thicknessMm: 19,
  material: 'wood',
};

const DEFAULT_TOOLS: ToolInput[] = [
  {
    id: 'em-3',
    name: '3 mm flat end mill',
    type: 'flat-end-mill',
    diameterMm: 3,
    flutes: 2,
    feedRateMmPerMin: 800,
    plungeRateMmPerMin: 200,
    depthPerPassMm: 1,
  },
  {
    id: 'em-6',
    name: '6 mm flat end mill',
    type: 'flat-end-mill',
    diameterMm: 6,
    flutes: 2,
    feedRateMmPerMin: 1000,
    plungeRateMmPerMin: 250,
    depthPerPassMm: 2,
  },
  {
    id: 'em-1-5',
    name: '1.5 mm flat end mill',
    type: 'flat-end-mill',
    diameterMm: 1.5,
    flutes: 2,
    feedRateMmPerMin: 500,
    plungeRateMmPerMin: 120,
    depthPerPassMm: 0.5,
  },
  {
    id: 'vbit-adj',
    name: 'Adjustable V-bit',
    type: 'v-bit',
    diameterMm: 6,
    angleDeg: 60,
    tipDiameterMm: 0.2,
    feedRateMmPerMin: 600,
    plungeRateMmPerMin: 150,
    depthPerPassMm: 1,
    notes: 'Set the angle to the current setting of the bit.',
  },
];

const KEYS = {
  workpiece: 'workspace.workpiece',
  toolsSeeded: 'tools.seeded',
  materialsSeeded: 'tools.materialsSeeded',
  materials: 'materials.library',
} as const;

/** save_material: a material, plus its old name when it is renamed. */
export const SaveMaterialSchema = MaterialSchema.extend({
  previousName: z.string().trim().min(1).max(50).optional(),
});

const MEASURED_Z_PLATE_ID = 'z-plate-measured';

/** A Z plate whose thickness the operator measured (from the generic preset's geometry). */
function measuredZPlate(thicknessMm: number) {
  const generic = PROBE_PRESETS[0]!;
  return ProbeProfileSchema.parse({
    ...generic,
    id: MEASURED_Z_PLATE_ID,
    name: 'Z touch plate (measured)',
    geometry: { ...generic.geometry, heightMm: thicknessMm },
    offsets: { xMm: 0, yMm: 0, zMm: thicknessMm },
  });
}

/** The simulator's probe: the same layout the 3D view draws (`probeLayout`). */
export function simulatedProbe(probe: ProbeProfile, stock: StockPlacement): SimProbe {
  return probeLayout(probe, stock);
}

/**
 * Each simulated tool sits a little differently in the collet (−5…+5 mm, fixed per tool id), so a
 * tool change really changes the tip height and Z has to be re-referenced or measured (B-05).
 */
export function simulatedStickOut(toolId: string): number {
  let h = 2166136261;
  for (let i = 0; i < toolId.length; i++) h = Math.imul(h ^ toolId.charCodeAt(i), 16777619) >>> 0;
  return Math.round(((h % 1001) / 100 - 5) * 100) / 100;
}

export interface WorkspaceState {
  workpiece: Workpiece;
  tools: ToolRecord[];
  installedTool: ToolRecord | null;
  /** Effective Z offset of the active probe (what Probe Z uses); null without an active probe. */
  touchPlateThicknessMm: number | null;
  probes: ProbeProfile[];
  activeProbeId: string | null;
  /** The material library (names and starting values for tool rows). */
  materials: Material[];
  /** The operator's usual X/Y work zero (machine coordinates), restored after homing. */
  savedZero: SavedZero | null;
}

/** An X/Y work zero kept as machine coordinates; valid only after homing, same workpiece place. */
export interface SavedZero {
  x: number;
  y: number;
  savedAt: string;
}

/** Workpiece setup, tool library, installed tool and touch plate — shared by UI, AI and MCP. */
export class WorkspaceService {
  private readonly installedToolKey: string;
  private readonly touchPlateKey: string;
  private readonly activeProbeKey: string;
  private readonly savedZeroKey: string;

  constructor(
    private readonly store: Store,
    private readonly runtime: MachineRuntime,
    private readonly profile: MachineProfile,
    private readonly hub: EventHub,
    serialPort?: string,
  ) {
    // Legacy keys were shared with the simulator. Live setup requires its own recorded tool and measured plate.
    const scope = runtime.mode === 'hardware' ? `workspace.live.${serialPort ?? ''}` : 'workspace';
    this.installedToolKey = `${scope}.installedTool`;
    this.touchPlateKey = `${scope}.touchPlateThicknessMm`;
    this.activeProbeKey = `${scope}.activeProbe`;
    this.savedZeroKey = `${scope}.savedZero`;
    // Default tools are seeded once; the operator may change or delete them afterwards.
    if (!this.store.getSetting<boolean>(KEYS.toolsSeeded)) {
      for (const tool of DEFAULT_TOOLS) {
        if (!this.store.getTool(tool.id)) this.store.upsertTool(normalizeTool(tool));
      }
      this.store.setSetting(KEYS.toolsSeeded, true);
    }
    // The material library starts from the defaults once; the operator edits it afterwards.
    if (this.store.getSetting(KEYS.materials) === null) {
      this.store.setSetting(KEYS.materials, DEFAULT_MATERIALS);
    }
    // Material rows (MDF, plywood, …) are added once to tools that have none yet.
    if (!this.store.getSetting<boolean>(KEYS.materialsSeeded)) {
      for (const tool of this.store.listTools()) {
        if (tool.materials?.length) continue;
        this.store.upsertTool({ ...tool, materials: presetMaterials(tool, this.listMaterials()) });
      }
      this.store.setSetting(KEYS.materialsSeeded, true);
    }
    if (!this.store.getSetting(KEYS.workpiece))
      this.store.setSetting(KEYS.workpiece, DEFAULT_WORKPIECE);
    if (runtime.sim) {
      // Simulation starts with the 3 mm tool installed and the virtual 10 mm touch plate.
      if (this.store.getSetting(this.installedToolKey) === null)
        this.store.setSetting(this.installedToolKey, 'em-3');
      if (this.store.getSetting(this.touchPlateKey) === null) {
        this.store.setSetting(
          this.touchPlateKey,
          runtime.sim.adapter.virtualTouchPlate?.thicknessMm ?? 10,
        );
      }
    } else if (
      this.store.getSetting(this.touchPlateKey) === null &&
      profile.probe.touchPlateThicknessMm
    ) {
      this.store.setSetting(this.touchPlateKey, profile.probe.touchPlateThicknessMm);
    }
    this.initProbes(runtime.mode === 'hardware');
    const installed = this.getInstalledTool();
    runtime.controller.setInstalledTool({ actor: SYSTEM_ACTOR }, installed?.id ?? null);
    this.syncSimulatedStock(this.getWorkpiece());
    this.syncSimulatedTool(installed);
    this.syncSimulatedProbe();
  }

  state(): WorkspaceState {
    return {
      workpiece: this.getWorkpiece(),
      tools: this.store.listTools(),
      installedTool: this.getInstalledTool(),
      touchPlateThicknessMm: this.getActiveProbe()?.offsets.zMm ?? null,
      probes: this.listProbes(),
      activeProbeId: this.getActiveProbe()?.id ?? null,
      materials: this.listMaterials(),
      savedZero: this.getSavedZero(),
    };
  }

  // ---- saved work zero --------------------------------------------------------------------

  getSavedZero(): SavedZero | null {
    const z = this.store.getSetting<SavedZero>(this.savedZeroKey);
    return z && Number.isFinite(z.x) && Number.isFinite(z.y) ? z : null;
  }

  /** Keeps the current X/Y work zero (the G54 origin in machine coordinates) as the default. */
  saveZero(origin: { x: number; y: number }): SavedZero {
    const saved: SavedZero = { x: origin.x, y: origin.y, savedAt: new Date().toISOString() };
    this.store.setSetting(this.savedZeroKey, saved);
    this.publish();
    return saved;
  }

  clearSavedZero(): void {
    this.store.setSetting(this.savedZeroKey, null);
    this.publish();
  }

  // ---- material library -------------------------------------------------------------------

  listMaterials(): Material[] {
    const stored = this.store.getSetting<unknown[]>(KEYS.materials);
    if (!Array.isArray(stored)) return DEFAULT_MATERIALS;
    return stored.flatMap((m) => {
      const r = MaterialSchema.safeParse(m);
      return r.success ? [r.data] : [];
    });
  }

  /**
   * Adds or updates a material. A rename (previousName) also renames the material in every tool's
   * rows and on the workpiece, so cutting data keeps applying.
   */
  saveMaterial(input: unknown): Material {
    const { previousName, ...rest } = SaveMaterialSchema.parse(input);
    const material = MaterialSchema.parse(rest);
    const list = this.listMaterials();
    const key = normalizeMaterial(material.name);
    const oldKey = normalizeMaterial(previousName ?? material.name);
    // A new material (no previousName) never replaces one of the same name.
    const clash = list.some((m) => normalizeMaterial(m.name) === key);
    if (clash && (!previousName || key !== oldKey)) {
      throw new Error(`A material named '${material.name}' already exists`);
    }
    const index = list.findIndex((m) => normalizeMaterial(m.name) === oldKey);
    if (previousName && index < 0) throw new Error(`Unknown material '${previousName}'`);
    const next = [...list];
    if (index >= 0) next[index] = material;
    else next.push(material);
    if (key !== oldKey || (previousName && previousName !== material.name)) {
      this.assertNotRunning();
      for (const tool of this.store.listTools()) {
        if (!tool.materials?.some((r) => normalizeMaterial(r.material) === oldKey)) continue;
        this.store.upsertTool({
          ...tool,
          materials: tool.materials.map((r) =>
            normalizeMaterial(r.material) === oldKey ? { ...r, material: material.name } : r,
          ),
        });
      }
      const wp = this.getWorkpiece();
      if (normalizeMaterial(wp.material) === oldKey) {
        this.store.setSetting(KEYS.workpiece, { ...wp, material: material.name });
      }
    }
    this.store.setSetting(KEYS.materials, next);
    this.publish();
    return material;
  }

  /**
   * Removes a material from the library and its rows from every tool. Refused while the
   * workpiece uses it.
   */
  deleteMaterial(name: string): { deleted: string; toolRowsRemoved: number } {
    const key = normalizeMaterial(name);
    const list = this.listMaterials();
    if (!list.some((m) => normalizeMaterial(m.name) === key)) {
      throw new Error(`Unknown material '${name}'`);
    }
    if (normalizeMaterial(this.getWorkpiece().material) === key) {
      throw new Error(`The workpiece uses ${name}. Choose another material for it first.`);
    }
    let removed = 0;
    for (const tool of this.store.listTools()) {
      const rows = tool.materials ?? [];
      const kept = rows.filter((r) => normalizeMaterial(r.material) !== key);
      if (kept.length === rows.length) continue;
      removed += rows.length - kept.length;
      this.store.upsertTool({ ...tool, materials: kept });
    }
    this.store.setSetting(
      KEYS.materials,
      list.filter((m) => normalizeMaterial(m.name) !== key),
    );
    this.publish();
    return { deleted: name, toolRowsRemoved: removed };
  }

  getWorkpiece(): Workpiece {
    return this.store.getSetting<Workpiece>(KEYS.workpiece) ?? DEFAULT_WORKPIECE;
  }

  setWorkpiece(input: unknown): Workpiece {
    const { spoilboard, ...stock } = WorkpieceSchema.parse(input);
    // No spoilboard is stored as its absence (today's behaviour: cuts stay inside the stock).
    const wp: Workpiece = spoilboard ? { ...stock, spoilboard } : stock;
    this.assertNotRunning();
    this.store.setSetting(KEYS.workpiece, wp);
    this.syncSimulatedStock(wp);
    this.syncSimulatedProbe();
    this.publish();
    return wp;
  }

  listTools(): ToolRecord[] {
    return this.store.listTools();
  }

  getTool(id: string): ToolRecord | null {
    return this.store.getTool(id);
  }

  /** Removes a tool from the library. The installed tool cannot be deleted. */
  deleteTool(id: string): void {
    if (!this.store.getTool(id)) throw new Error(`Unknown tool '${id}'`);
    if (this.getInstalledTool()?.id === id) {
      throw new Error('The installed tool cannot be deleted. Record another tool first.');
    }
    this.store.deleteTool(id);
    this.publish();
  }

  /**
   * Cutting values for a tool (default: the installed one) and material (default: the
   * workpiece's): tool default → material row → job overrides.
   */
  cuttingData(
    options: {
      toolId?: string | undefined;
      material?: string | undefined;
      job?: {
        feedRateMmPerMin?: number | null | undefined;
        plungeRateMmPerMin?: number | null | undefined;
        depthPerPassMm?: number | null | undefined;
        stepoverPercent?: number | null | undefined;
      };
    } = {},
  ) {
    const tool = options.toolId ? this.store.getTool(options.toolId) : this.getInstalledTool();
    if (!tool) return null;
    const material = options.material ?? this.getWorkpiece().material;
    return {
      toolId: tool.id,
      workpieceMaterial: material,
      ...cuttingData(tool, material, options.job),
    };
  }

  saveTool(input: unknown): ToolRecord {
    const tool = this.store.upsertTool(normalizeTool(ToolInputSchema.parse(input)));
    // Geometry changes of the installed tool (e.g. a new V-bit angle) reach the simulator.
    if (this.getInstalledTool()?.id === tool.id) this.syncSimulatedTool(tool);
    this.publish();
    return tool;
  }

  getInstalledTool(): ToolRecord | null {
    const id = this.store.getSetting<string>(this.installedToolKey);
    return id ? this.store.getTool(id) : null;
  }

  /** Records a manual tool change. Invalidates the Z reference (the new tool has another length). */
  installTool(toolId: string | null, actor: Actor, lease: string): ToolRecord | null {
    const tool = toolId ? this.store.getTool(toolId) : null;
    if (toolId && !tool) throw new Error(`Unknown tool '${toolId}'`);
    this.runtime.controller.setInstalledTool({ actor, lease }, tool?.id ?? null);
    this.store.setSetting(this.installedToolKey, tool?.id ?? null);
    this.syncSimulatedTool(tool);
    this.publish();
    return tool;
  }

  /** Sets the effective Z offset of the active probe (the "plate thickness" of a Z plate). */
  setTouchPlateThickness(mm: number): void {
    if (!(mm > 0 && mm <= 50)) throw new Error('Touch plate thickness must be 0–50 mm');
    const active = this.getActiveProbe();
    if (active) {
      this.saveProbe({ ...active, offsets: { ...active.offsets, zMm: mm } });
      return;
    }
    // No probe selected: the operator just measured a Z plate; record it as its own probe.
    const measured = this.getProbe(MEASURED_Z_PLATE_ID);
    this.saveProbe(
      measured ? { ...measured, offsets: { ...measured.offsets, zMm: mm } } : measuredZPlate(mm),
    );
    this.selectProbe(MEASURED_Z_PLATE_ID);
  }

  // ---- probe library (ADR-0010) -------------------------------------------------------------

  listProbes(): ProbeProfile[] {
    return this.store.listProbes().map((r) => ProbeProfileSchema.parse(JSON.parse(r.profile)));
  }

  getProbe(id: string): ProbeProfile | null {
    const record = this.store.getProbe(id);
    return record ? ProbeProfileSchema.parse(JSON.parse(record.profile)) : null;
  }

  getActiveProbe(): ProbeProfile | null {
    const id = this.store.getSetting<string>(this.activeProbeKey);
    return id ? this.getProbe(id) : null;
  }

  saveProbe(input: unknown): ProbeProfile {
    const probe = ProbeProfileSchema.parse(input);
    this.store.upsertProbe({ id: probe.id, name: probe.name, type: probe.type, profile: probe });
    if (this.getActiveProbe()?.id === probe.id) this.syncSimulatedProbe();
    this.publish();
    return probe;
  }

  duplicateProbe(id: string, copy: { id?: string | undefined; name?: string | undefined }) {
    const source = this.getProbe(id);
    if (!source) throw new Error(`Unknown probe '${id}'`);
    let newId = copy.id ?? `${source.id.slice(0, 33)}-copy`;
    for (let n = 2; !copy.id && this.store.getProbe(newId); n++) {
      newId = `${source.id.slice(0, 33)}-copy${n}`;
    }
    if (this.store.getProbe(newId)) throw new Error(`Probe '${newId}' already exists`);
    return this.saveProbe({ ...source, id: newId, name: copy.name ?? `${source.name} (copy)` });
  }

  deleteProbe(id: string): void {
    if (!this.store.getProbe(id)) throw new Error(`Unknown probe '${id}'`);
    const wasActive = this.getActiveProbe()?.id === id;
    this.store.deleteProbe(id);
    if (wasActive) {
      this.store.setSetting(this.activeProbeKey, null);
      this.syncSimulatedProbe();
    }
    this.publish();
  }

  /** Chooses the probe on the machine. Does not move anything or change references. */
  selectProbe(id: string | null): ProbeProfile | null {
    const probe = id ? this.getProbe(id) : null;
    if (id && !probe) throw new Error(`Unknown probe '${id}'`);
    this.store.setSetting(this.activeProbeKey, probe?.id ?? null);
    this.syncSimulatedProbe();
    this.publish();
    return probe;
  }

  /**
   * Seeds the presets once and migrates the former single "touch plate thickness": in simulation
   * it becomes the generic plate's offset, live a measured value becomes a probe of its own.
   * Live never gets an unmeasured default probe.
   */
  private initProbes(live: boolean): void {
    if (!this.store.getSetting<boolean>('probes.seeded')) {
      for (const preset of PROBE_PRESETS) {
        if (!this.store.getProbe(preset.id!)) {
          const probe = ProbeProfileSchema.parse(preset);
          this.store.upsertProbe({
            id: probe.id,
            name: probe.name,
            type: probe.type,
            profile: probe,
          });
        }
      }
      this.store.setSetting('probes.seeded', true);
    }
    // B-02: the generic plate is a loose plate put under the tool (B-01 seeded a fixed spot).
    if (!this.store.getSetting<boolean>('probes.underToolDefault')) {
      const generic = this.getProbe('generic-z-plate');
      const p = generic?.placement;
      if (generic && p?.mode === 'stock-top' && p.xMm === 30 && p.yMm === 30) {
        const probe = {
          ...generic,
          placement: { ...p, mode: 'under-tool' as const, xMm: 0, yMm: 0 },
        };
        this.store.upsertProbe({
          id: probe.id,
          name: probe.name,
          type: probe.type,
          profile: probe,
        });
      }
      this.store.setSetting('probes.underToolDefault', true);
    }
    if (this.store.getSetting(this.activeProbeKey) !== null) return;
    const legacy = this.store.getSetting<number>(this.touchPlateKey);
    if (live) {
      if (legacy === null) return;
      const probe = measuredZPlate(legacy);
      if (!this.store.getProbe(probe.id)) {
        this.store.upsertProbe({
          id: probe.id,
          name: probe.name,
          type: probe.type,
          profile: probe,
        });
      }
      this.store.setSetting(this.activeProbeKey, probe.id);
      return;
    }
    const generic = this.getProbe('generic-z-plate');
    if (generic && legacy !== null && generic.offsets.zMm !== legacy) {
      const probe = { ...generic, offsets: { ...generic.offsets, zMm: legacy } };
      this.store.upsertProbe({ id: probe.id, name: probe.name, type: probe.type, profile: probe });
    }
    if (generic) this.store.setSetting(this.activeProbeKey, generic.id);
  }

  /** The simulated probe: the active probe's physical geometry at its placement. */
  private syncSimulatedProbe(): void {
    const sim = this.runtime.sim;
    if (!sim) return;
    const probe = this.getActiveProbe();
    if (!probe) return sim.adapter.setTouchPlate(null);
    const wp = this.getWorkpiece();
    const stock = stockPlacementFor(
      { x: wp.widthMm, y: wp.depthMm, z: wp.thicknessMm },
      this.profile,
      sim.adapter.tableHeight,
      wp.spoilboard?.thicknessMm ?? 0,
    );
    sim.adapter.setTouchPlate(simulatedProbe(probe, stock));
  }

  private syncSimulatedStock(wp: Workpiece): void {
    const sim = this.runtime.sim;
    if (!sim) return;
    const size = { x: wp.widthMm, y: wp.depthMm, z: wp.thicknessMm };
    // The spoilboard lies on the table and the stock on the spoilboard.
    sim.adapter.setSpoilboard(wp.spoilboard ?? null);
    const placement = stockPlacementFor(
      size,
      this.profile,
      sim.adapter.tableHeight,
      wp.spoilboard?.thicknessMm ?? 0,
    );
    sim.adapter.setStock({ ...placement, material: wp.material });
  }

  private syncSimulatedTool(tool: ToolRecord | null): void {
    if (tool) {
      this.runtime.sim?.adapter.setTool({
        diameterMm: tool.diameterMm,
        lengthOffsetMm: simulatedStickOut(tool.id),
        ...(tool.type === 'v-bit' && tool.angleDeg
          ? { angleDeg: tool.angleDeg, tipDiameterMm: tool.tipDiameterMm ?? 0 }
          : {}),
      });
    }
  }

  private assertNotRunning(): void {
    const s = this.runtime.controller.getSnapshot().state;
    if (s === 'RUNNING' || s === 'HOLD' || s === 'TOOL_CHANGE') {
      throw new Error('Cannot change the workpiece while a job is running');
    }
  }

  private publish(): void {
    this.hub.publish({ type: 'workspace', state: this.state() });
  }
}

function normalizeTool(t: ToolInput) {
  return {
    id: t.id,
    name: t.name,
    type: t.type,
    diameterMm: t.diameterMm,
    flutes: t.flutes ?? null,
    feedRateMmPerMin: t.feedRateMmPerMin ?? null,
    plungeRateMmPerMin: t.plungeRateMmPerMin ?? null,
    depthPerPassMm: t.depthPerPassMm ?? null,
    angleDeg: t.type === 'v-bit' ? (t.angleDeg ?? null) : null,
    tipDiameterMm: t.type === 'v-bit' ? (t.tipDiameterMm ?? 0) : null,
    pitchMm: t.type === 'thread-mill' ? (t.pitchMm ?? null) : null,
    threadDiameterMm: t.type === 'thread-mill' ? (t.threadDiameterMm ?? null) : null,
    stepoverPercent: t.stepoverPercent ?? null,
    spindleRpm: t.spindleRpm ?? null,
    materials: t.materials?.length ? t.materials : null,
    notes: t.notes ?? null,
  };
}
