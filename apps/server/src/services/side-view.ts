import type { CamResult } from '@envisix/cam';
import { interpret } from '@envisix/gcode';

/**
 * Side view of a drawing's G-code (Estlcam Seitenansicht): what each tool's program would cut,
 * how deep, and where tabs hold the parts. Built from the generated G-code itself, so the view
 * shows the moves the machine would make.
 */

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface SideViewToolInput {
  toolId: string;
  name: string;
  type: string;
  diameterMm: number;
  angleDeg?: number | null | undefined;
  tipDiameterMm?: number | null | undefined;
  /** The CAM run of this tool's job, or null with `error` when it could not be made. */
  result: CamResult | null;
  error?: string | undefined;
}

export interface SideViewInput {
  stock: {
    widthMm: number;
    depthMm: number;
    thicknessMm: number;
    /** Front-left corner of the workpiece in work coordinates. */
    xMm: number;
    yMm: number;
  };
  spoilboard: { thicknessMm: number; cutThroughAllowanceMm: number } | null;
  safeZMm: number;
  /** Tools in program order. */
  tools: SideViewToolInput[];
  /** Label of a drawing object by key (`s3`, `l0`). */
  label: (key: string) => string;
  includeSegments: boolean;
}

export interface SideViewObject {
  key: string;
  label: string;
  /** Deepest cutting move of the object, positive mm below the workpiece top. */
  depthMm: number;
  /** Cuts below the workpiece bottom (into the spoilboard). */
  through: boolean;
  /** Tabs that hold the object, with their top below the workpiece top. */
  tabs: number;
  tabTopDepthMm: number | null;
  /** G-code lines of the object (1-based, inclusive), with includeSegments. */
  lines?: [number, number][];
}

export function buildSideView(input: SideViewInput) {
  const { stock } = input;
  const tools = input.tools.map((t) => {
    const base = {
      toolId: t.toolId,
      name: t.name,
      type: t.type,
      diameterMm: t.diameterMm,
      ...(t.angleDeg ? { angleDeg: t.angleDeg } : {}),
      ...(t.tipDiameterMm ? { tipDiameterMm: t.tipDiameterMm } : {}),
    };
    const result = t.result;
    if (!result || !result.ok) {
      const errors = result?.diagnostics.filter((d) => d.severity === 'error') ?? [];
      return {
        ...base,
        ok: false as const,
        error: t.error ?? (errors.map((d) => d.message).join('; ') || 'CAM failed'),
        depthMm: 0,
        objects: [] as SideViewObject[],
        tabs: [] as { x: number; y: number; topZ: number }[],
        lines: 0,
        estimatedSeconds: 0,
      };
    }
    const { segments } = interpret(result.gcode);
    // The object of every G-code line.
    const lineObject: (string | undefined)[] = [];
    const ranges = new Map<string, [number, number][]>();
    for (const p of result.summary.pathLines ?? []) {
      const key = p.object ? p.object.slice(p.object.indexOf(':') + 1) : `path${p.operation}`;
      for (let l = p.fromLine; l <= p.toLine; l++) lineObject[l] = key;
      const list = ranges.get(key) ?? [];
      const last = list[list.length - 1];
      if (last && last[1] + 1 >= p.fromLine) last[1] = p.toLine;
      else list.push([p.fromLine, p.toLine]);
      ranges.set(key, list);
    }
    const deepest = new Map<string, number>();
    let minZ = 0;
    for (const s of segments) {
      if (s.kind === 'rapid') continue;
      const z = Math.min(s.from.z, s.to.z);
      minZ = Math.min(minZ, z);
      const key = lineObject[s.line];
      if (key) deepest.set(key, Math.min(deepest.get(key) ?? 0, z));
    }
    const tabsOf = new Map<string, { count: number; top: number }>();
    for (const p of result.paths) {
      if (!p.tabs?.length || p.tabTopDepthMm === undefined) continue;
      const key = p.object ? p.object.slice(p.object.indexOf(':') + 1) : `path${p.operation}`;
      const was = tabsOf.get(key);
      tabsOf.set(key, {
        count: (was?.count ?? 0) + p.tabs.length,
        top: Math.min(was?.top ?? Infinity, p.tabTopDepthMm),
      });
    }
    const objects: SideViewObject[] = [...ranges.keys()].map((key) => {
      const depth = r3(-(deepest.get(key) ?? 0));
      const tab = tabsOf.get(key);
      return {
        key,
        label: input.label(key),
        depthMm: depth,
        through: depth > stock.thicknessMm + 1e-6,
        tabs: tab?.count ?? 0,
        tabTopDepthMm: tab ? r3(tab.top) : null,
        ...(input.includeSegments ? { lines: ranges.get(key)! } : {}),
      };
    });
    const flat: number[] = [];
    if (input.includeSegments) {
      for (const s of segments) {
        flat.push(
          s.kind === 'rapid' ? 0 : 1,
          r3(s.from.x),
          r3(s.from.y),
          r3(s.from.z),
          r3(s.to.x),
          r3(s.to.y),
          r3(s.to.z),
          s.line,
        );
      }
    }
    return {
      ...base,
      ok: true as const,
      depthMm: r3(-minZ),
      objects,
      tabs: result.summary.tabs ?? [],
      lines: result.gcode.length,
      /** Machining time of this tool's program (Estlcam Vorschau: Bearbeitungszeit). */
      estimatedSeconds: Math.round(result.summary.estimatedSeconds),
      ...(input.includeSegments ? { segmentStride: 8, segments: flat } : {}),
    };
  });
  const depths = tools.map((t) => t.depthMm);
  const maxDepthMm = depths.length ? Math.max(...depths) : 0;
  const deepest = tools
    .flatMap((t) => t.objects)
    .reduce<SideViewObject | null>((a, o) => (a && a.depthMm >= o.depthMm ? a : o), null);
  return {
    stock: input.stock,
    spoilboard: input.spoilboard,
    safeZMm: input.safeZMm,
    maxDepthMm,
    deepestObject: deepest ? { key: deepest.key, label: deepest.label } : null,
    throughStock: maxDepthMm > stock.thicknessMm + 1e-6,
    estimatedSeconds: tools.reduce((sum, t) => sum + t.estimatedSeconds, 0),
    tools,
  };
}
