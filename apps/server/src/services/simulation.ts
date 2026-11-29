import type { SimWarning } from '@envisix/simulator';
import type { MachineRuntime } from '../runtime.ts';

const warningsByRuntime = new WeakMap<MachineRuntime, SimWarning[]>();

/** Snapshot of simulation-only state for the UI (never available in hardware mode). */
export function simulationState(runtime: MachineRuntime) {
  const sim = runtime.sim;
  if (!sim) return null;
  let recentWarnings = warningsByRuntime.get(runtime);
  if (!recentWarnings) {
    recentWarnings = [];
    warningsByRuntime.set(runtime, recentWarnings);
  }
  for (const w of sim.adapter.drainWarnings()) {
    recentWarnings.push(w);
    if (recentWarnings.length > 50) recentWarnings.shift();
  }
  const status = runtime.controller.getSnapshot().status;
  const physical = sim.adapter.physicalPosition();
  const tip = sim.adapter.tipPosition();
  // physical = machine + offset (offset reflects power-up position and lost steps).
  const offset = status
    ? {
        x: physical.x - status.mpos.x,
        y: physical.y - status.mpos.y,
        z: physical.z - status.mpos.z,
      }
    : null;
  const hm = sim.adapter.stock;
  return {
    speed: sim.driver.speed,
    virtualTimeMs: Math.round(sim.driver.clock.now()),
    physicalTip: tip,
    physicalToMachineOffset: offset,
    tool: sim.adapter.currentTool,
    touchPlate: sim.adapter.virtualTouchPlate,
    stock: hm
      ? {
          origin: hm.placement.origin,
          size: hm.placement.size,
          material: hm.placement.material ?? 'wood',
          revision: hm.revision,
          resolutionMm: hm.resolutionMm,
          cols: hm.cols,
          rows: hm.rows,
        }
      : null,
    warnings: [...recentWarnings],
  };
}

/** Heightmap as depth below the stock top, quantized to bytes (0 = untouched, 255 = through). */
export function heightmapPayload(runtime: MachineRuntime) {
  const hm = runtime.sim?.adapter.stock;
  if (!hm) return null;
  const depth = new Uint8Array(hm.heights.length);
  const thickness = hm.placement.size.z;
  for (let i = 0; i < hm.heights.length; i++) {
    const d = (hm.topZ - (hm.heights[i] ?? hm.topZ)) / thickness;
    depth[i] = Math.max(0, Math.min(255, Math.round(d * 255)));
  }
  return {
    cols: hm.cols,
    rows: hm.rows,
    resolutionMm: hm.resolutionMm,
    origin: hm.placement.origin,
    size: hm.placement.size,
    revision: hm.revision,
    depthScaleMm: thickness / 255,
    data: Buffer.from(depth).toString('base64'),
  };
}
