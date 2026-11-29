import type { Actor } from '@envisix/machine-core';
import type { Store, ToolRecord } from '@envisix/persistence';
import type { MachineProfile } from '@envisix/shared';
import { z } from 'zod';
import { stockPlacementFor, SYSTEM_ACTOR, type MachineRuntime } from '../runtime.ts';
import type { EventHub } from './events.ts';

export const WorkpieceSchema = z.object({
  widthMm: z.number().positive().max(1000),
  depthMm: z.number().positive().max(1000),
  thicknessMm: z.number().positive().max(200),
  material: z.string().trim().min(1).max(50),
});
export type Workpiece = z.infer<typeof WorkpieceSchema>;

export const ToolInputSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  name: z.string().trim().min(1).max(80),
  type: z.enum(['flat-end-mill', 'ball-end-mill', 'v-bit']),
  diameterMm: z.number().positive().max(50),
  flutes: z.number().int().positive().max(12).nullable().optional(),
  feedRateMmPerMin: z.number().positive().nullable().optional(),
  plungeRateMmPerMin: z.number().positive().nullable().optional(),
  depthPerPassMm: z.number().positive().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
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
];

const KEYS = {
  workpiece: 'workspace.workpiece',
  installedTool: 'workspace.installedTool',
  touchPlate: 'workspace.touchPlateThicknessMm',
} as const;

export interface WorkspaceState {
  workpiece: Workpiece;
  tools: ToolRecord[];
  installedTool: ToolRecord | null;
  touchPlateThicknessMm: number | null;
}

/** Workpiece setup, tool library, installed tool and touch plate — shared by UI, AI and MCP. */
export class WorkspaceService {
  constructor(
    private readonly store: Store,
    private readonly runtime: MachineRuntime,
    private readonly profile: MachineProfile,
    private readonly hub: EventHub,
  ) {
    if (this.store.listTools().length === 0) {
      for (const tool of DEFAULT_TOOLS) this.store.upsertTool(normalizeTool(tool));
    }
    if (!this.store.getSetting(KEYS.workpiece))
      this.store.setSetting(KEYS.workpiece, DEFAULT_WORKPIECE);
    if (runtime.sim) {
      // Simulation starts with the 3 mm tool installed and the virtual 10 mm touch plate.
      if (this.store.getSetting(KEYS.installedTool) === null)
        this.store.setSetting(KEYS.installedTool, 'em-3');
      if (this.store.getSetting(KEYS.touchPlate) === null) {
        this.store.setSetting(
          KEYS.touchPlate,
          runtime.sim.adapter.virtualTouchPlate?.thicknessMm ?? 10,
        );
      }
    } else if (
      this.store.getSetting(KEYS.touchPlate) === null &&
      profile.probe.touchPlateThicknessMm
    ) {
      this.store.setSetting(KEYS.touchPlate, profile.probe.touchPlateThicknessMm);
    }
    const installed = this.getInstalledTool();
    runtime.controller.setInstalledTool({ actor: SYSTEM_ACTOR }, installed?.id ?? null);
    this.syncSimulation();
  }

  state(): WorkspaceState {
    return {
      workpiece: this.getWorkpiece(),
      tools: this.store.listTools(),
      installedTool: this.getInstalledTool(),
      touchPlateThicknessMm: this.store.getSetting<number>(KEYS.touchPlate),
    };
  }

  getWorkpiece(): Workpiece {
    return this.store.getSetting<Workpiece>(KEYS.workpiece) ?? DEFAULT_WORKPIECE;
  }

  setWorkpiece(input: unknown): Workpiece {
    const wp = WorkpieceSchema.parse(input);
    this.assertNotRunning();
    this.store.setSetting(KEYS.workpiece, wp);
    this.syncSimulation();
    this.publish();
    return wp;
  }

  listTools(): ToolRecord[] {
    return this.store.listTools();
  }

  saveTool(input: unknown): ToolRecord {
    const tool = this.store.upsertTool(normalizeTool(ToolInputSchema.parse(input)));
    this.publish();
    return tool;
  }

  getInstalledTool(): ToolRecord | null {
    const id = this.store.getSetting<string>(KEYS.installedTool);
    return id ? this.store.getTool(id) : null;
  }

  /** Records a manual tool change. Invalidates the Z reference (the new tool has another length). */
  installTool(toolId: string | null, actor: Actor, lease: string): ToolRecord | null {
    const tool = toolId ? this.store.getTool(toolId) : null;
    if (toolId && !tool) throw new Error(`Unknown tool '${toolId}'`);
    this.runtime.controller.setInstalledTool({ actor, lease }, tool?.id ?? null);
    this.store.setSetting(KEYS.installedTool, tool?.id ?? null);
    this.syncSimulation();
    this.publish();
    return tool;
  }

  setTouchPlateThickness(mm: number): void {
    if (!(mm > 0 && mm <= 50)) throw new Error('Touch plate thickness must be 0–50 mm');
    this.store.setSetting(KEYS.touchPlate, mm);
    this.publish();
  }

  private syncSimulation(): void {
    const sim = this.runtime.sim;
    if (!sim) return;
    const wp = this.getWorkpiece();
    sim.adapter.setStock(stockPlacementFor({ x: wp.widthMm, y: wp.depthMm, z: wp.thicknessMm }));
    const tool = this.getInstalledTool();
    if (tool) sim.adapter.setTool({ diameterMm: tool.diameterMm, lengthOffsetMm: 0 });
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
    notes: t.notes ?? null,
  };
}
