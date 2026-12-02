import type { Actor } from '@envisix/machine-core';
import type { Store, ToolRecord } from '@envisix/persistence';
import {
  PROBE_PRESETS,
  ProbeProfileSchema,
  type MachineProfile,
  type ProbeProfile,
} from '@envisix/shared';
import { z } from 'zod';
import type { SimProbe, StockPlacement } from '@envisix/simulator';
import { stockPlacementFor, SYSTEM_ACTOR, type MachineRuntime } from '../runtime.ts';
import type { EventHub } from './events.ts';

export const WorkpieceSchema = z.object({
  widthMm: z.number().positive().max(1000),
  depthMm: z.number().positive().max(1000),
  thicknessMm: z.number().positive().max(200),
  material: z.string().trim().min(1).max(50),
});
export type Workpiece = z.infer<typeof WorkpieceSchema>;

export const ToolInputSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    name: z.string().trim().min(1).max(80),
    type: z.enum(['flat-end-mill', 'ball-end-mill', 'v-bit']),
    diameterMm: z.number().positive().max(50),
    flutes: z.number().int().positive().max(12).nullable().optional(),
    feedRateMmPerMin: z.number().positive().nullable().optional(),
    plungeRateMmPerMin: z.number().positive().nullable().optional(),
    depthPerPassMm: z.number().positive().nullable().optional(),
    angleDeg: z.number().min(10).max(170).nullable().optional(),
    tipDiameterMm: z.number().min(0).max(10).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
  })
  .refine((t) => t.type !== 'v-bit' || typeof t.angleDeg === 'number', {
    message: 'A V-bit needs its angle (angleDeg)',
    path: ['angleDeg'],
  });

const DEFAULT_WORKPIECE: Workpiece = {
  widthMm: 235,
  depthMm: 145,
  thicknessMm: 19,
  material: 'wood',
};

const DEFAULT_TOOLS: z.infer<typeof ToolInputSchema>[] = [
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
} as const;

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

/**
 * Converts a probe profile into the simulator's probe: physical geometry (not the calibrated
 * offsets) at its placement in the physical frame. A corner plate rests with its lips on two stock
 * edges, so its footprint reaches the lip width beyond them.
 */
export function simulatedProbe(probe: ProbeProfile, stock: StockPlacement): SimProbe {
  const g = probe.geometry;
  const thicknessMm = probe.type === 'xyz-corner' ? g.heightMm - g.recessDepthMm : g.heightMm;
  const footprint: NonNullable<SimProbe['footprint']> =
    probe.type === 'z-round'
      ? { kind: 'circle', radiusMm: (g.diameterMm ?? 0) / 2 }
      : { kind: 'rect', widthMm: g.widthMm ?? 0, lengthMm: g.lengthMm ?? 0 };
  const place = probe.placement;
  const o = stock.origin;
  if (place.mode === 'under-tool')
    return { thicknessMm, heightMm: g.heightMm, footprint, placement: { mode: 'under-tool' } };
  if (place.mode === 'bed-fixed') {
    return {
      thicknessMm,
      heightMm: g.heightMm,
      footprint,
      placement: {
        mode: 'fixed',
        x: place.xMm,
        y: place.yMm,
        rotationDeg: place.rotationDeg,
        base: 'table',
      },
    };
  }
  if (place.mode === 'stock-top') {
    return {
      thicknessMm,
      heightMm: g.heightMm,
      footprint,
      placement: {
        mode: 'fixed',
        x: o.x + place.xMm,
        y: o.y + place.yMm,
        rotationDeg: place.rotationDeg,
        base: 'stock',
      },
    };
  }
  const w = g.widthMm ?? 0;
  const l = g.lengthMm ?? 0;
  const right = place.corner.endsWith('right');
  const back = place.corner.startsWith('back');
  return {
    thicknessMm,
    heightMm: g.heightMm,
    footprint,
    placement: {
      mode: 'fixed',
      x: right ? o.x + stock.size.x + g.overhangMm.x - w / 2 : o.x - g.overhangMm.x + w / 2,
      y: back ? o.y + stock.size.y + g.overhangMm.y - l / 2 : o.y - g.overhangMm.y + l / 2,
      rotationDeg: 0,
      base: 'stock',
    },
  };
}

export interface WorkspaceState {
  workpiece: Workpiece;
  tools: ToolRecord[];
  installedTool: ToolRecord | null;
  /** Effective Z offset of the active probe (what Probe Z uses); null without an active probe. */
  touchPlateThicknessMm: number | null;
  probes: ProbeProfile[];
  activeProbeId: string | null;
}

/** Workpiece setup, tool library, installed tool and touch plate — shared by UI, AI and MCP. */
export class WorkspaceService {
  private readonly installedToolKey: string;
  private readonly touchPlateKey: string;
  private readonly activeProbeKey: string;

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
    // Seed default tools that are missing (new defaults also reach existing libraries).
    for (const tool of DEFAULT_TOOLS) {
      if (!this.store.getTool(tool.id)) this.store.upsertTool(normalizeTool(tool));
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
    };
  }

  getWorkpiece(): Workpiece {
    return this.store.getSetting<Workpiece>(KEYS.workpiece) ?? DEFAULT_WORKPIECE;
  }

  setWorkpiece(input: unknown): Workpiece {
    const wp = WorkpieceSchema.parse(input);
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
    );
    sim.adapter.setTouchPlate(simulatedProbe(probe, stock));
  }

  private syncSimulatedStock(wp: Workpiece): void {
    const sim = this.runtime.sim;
    if (!sim) return;
    const size = { x: wp.widthMm, y: wp.depthMm, z: wp.thicknessMm };
    const placement = stockPlacementFor(size, this.profile, sim.adapter.tableHeight);
    sim.adapter.setStock({ ...placement, material: wp.material });
  }

  private syncSimulatedTool(tool: ToolRecord | null): void {
    if (tool) {
      this.runtime.sim?.adapter.setTool({
        diameterMm: tool.diameterMm,
        lengthOffsetMm: 0,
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

function normalizeTool(t: z.infer<typeof ToolInputSchema>) {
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
    notes: t.notes ?? null,
  };
}
